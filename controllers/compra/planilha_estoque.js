const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { empresaDoLogin } = require('../../utils/parametros_cliente');
const { ErroFiltro } = require('../../utils/filtro_avancado');
const { avaliador } = require('../../utils/filtro_avancado_memoria');
const { TIPOS: TIPOS_PRODUTO, nomeTipo } = require('../../utils/produto_tipos');
const pe = require('../../services/estoque/planilha_estoque');
const unidadesEstoque = require('../../services/estoque/unidades');
const movimentacao = require('./movimentacao_estoque');
const filtrosPlanilha = require('./planilha_estoque_filtros');

/*
 * Compras > Estoque > Relatórios > Planilha do estoque geral (desktop VENDAS/RelEstoqueGeral.pas, permissão 061).
 * Decisões de 05/12/2026 em api/docs/estoque/planilha_estoque_geral.md; as contas em services/estoque/planilha_estoque.js.
 *
 *   GET /planilha_estoque           lista (061.01): texto, filial, setores (1,2), tipos (0..11), cadastro (todos |
 *                                   ativos | inativos), grupo, subgrupo (g:s), marca, categoria, fornecedor, ncm,
 *                                   tabela, unidade (saida | entrada | base), estoque (todas | positivo | negativo |
 *                                   zerado), tipo_estoque (atual | real | inventario), data_inicial, data_final,
 *                                   tipo_mvto, somente_movimentados=S, transacoes (filial:codigo,...), series,
 *                                   agrupar (nenhum | setor | grupo | subgrupo | marca | categoria | fornecedor | ncm),
 *                                   abrir (chave do grupo: os produtos dele), codigos, avancado, colunas, ordem,
 *                                   offset, limit (-1 = todos), somente_total=1
 *   GET /planilha_estoque/opcoes    empresas, setores, tabelas de preço, transações, séries, listas e permissões
 *   GET /planilha_estoque/filtros   catálogo do filtro avançado (planilha_estoque_filtros.js)
 *
 * Só leitura (sem tabela própria nem auditoria). Os números de todos os produtos são somados no banco em consultas
 * agregadas (cadastro, unidades, componentes do estoque real, estoque atual, inventário, movimentos e vendas do período)
 * e ficam 60 s em cache por usuário, setores, período, transações, séries e tabela; o resto (cadastro, situação, texto,
 * filtro avançado, agrupamento, ordem, paginação e exportação) é aplicado em memória. O desktop fazia de 15 a 30
 * consultas por produto.
 *
 * Visibilidade: só os setores das empresas liberadas ao usuário (e os vinculados a ele), como em Movimentação de
 * estoque; tabelas de preço: as do vendedor (todas para supervisor). Custos, valores de custo, LBC e LBV só com 009.11.
 */

const PRINCIPAL = bancoEmpresa.banco('principal');
const PUBLICO = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const lista = (v) => [...new Set(String(v ?? '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0))];
const listaComZero = (v) => [...new Set(String(v ?? '').split(',').map((x) => x.trim()).filter((x) => /^\d{1,3}$/.test(x)).map(Number))];
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const dataIso = (v) => {
	if (!v) return '';
	const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const texto = (v) => String(v ?? '').trim();

// Aba Venda e Faturamento > Estoque > Relatórios > 061 - Planilha do estoque geral
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const PERMISSAO = {
	consultar: { codigo: '061.01', nome: 'Acessar', item: 'Estoque &gt; Relatórios &gt; 061 - Planilha do estoque geral' },
	custos: { codigo: '009.11', nome: 'Visualizar custos', item: 'Cadastros &gt; Produtos &gt; 009 - Cadastro' },
};
const mensagemPermissao = (acao, p) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const pode = (req, chave) => helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId);
async function exigir(req, res) {
	if (await pode(req, 'consultar')) return true;
	res.status(403).json({ message: mensagemPermissao('consultar a planilha do estoque geral', PERMISSAO.consultar), permissao: PERMISSAO.consultar.codigo });
	return false;
}

// mvto_produtos.TIPO que o filtro de movimentos aceita (os do desktop, getTipoMovimento)
const TIPOS_MOVIMENTO = {
	A: 'Acerto de estoque', B: 'Balanço', E: 'Expedição', F: 'Faturamento', P: 'Produção (produto acabado)', PU: 'Produção (utilizado)',
	PP: 'Produção (perdido)', PSD: 'Produção (substituído)', PST: 'Produção (substituto)', R: 'Requerimento', C: 'Corretor de estoque',
	Q: 'Requisição', T: 'Transferência entre setores', J: 'Ajuste de empenho',
};

const PADROES = { cadastro: 'todos', unidade: 'saida', estoque: 'todas', tipo_estoque: 'atual', agrupar: 'nenhum' };
const MAX_DIAS = 3660;

/** Filtros da tela (fora o avançado e a paginação). Lança ErroFiltro (422) com período acima de 10 anos. */
function lerFiltros(q = {}) {
	const fim = dataValida(q.data_final) || hoje();
	let inicio = dataValida(q.data_inicial) || `${fim.slice(0, 8)}01`;
	let dataFinal = fim;
	if (inicio > dataFinal) [inicio, dataFinal] = [dataFinal, inicio];
	if (Date.parse(dataFinal) - Date.parse(inicio) > MAX_DIAS * 86400000) throw new ErroFiltro('O período dos movimentos pode ter no máximo 10 anos.');
	const transacoes = [...new Set(String(q.transacoes ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d+:\d+$/.test(s)))];
	return {
		texto: texto(q.texto).slice(0, 100),
		filial: inteiro(q.filial),
		setores: lista(q.setores),
		tipos: listaComZero(q.tipos).filter((t) => TIPOS_PRODUTO[t] !== undefined),
		cadastro: pe.SITUACOES_CADASTRO[q.cadastro] ? q.cadastro : PADROES.cadastro,
		grupo: lista(q.grupo),
		subgrupo: [...new Set(String(q.subgrupo ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d+:\d+$/.test(s)))],
		marca: lista(q.marca),
		categoria: lista(q.categoria),
		fornecedor: lista(q.fornecedor),
		ncm: lista(q.ncm),
		tabela: inteiro(q.tabela),
		unidade: pe.UNIDADES[q.unidade] ? q.unidade : PADROES.unidade,
		estoque: pe.SITUACOES_ESTOQUE[q.estoque] ? q.estoque : PADROES.estoque,
		tipo_estoque: pe.TIPOS_ESTOQUE[q.tipo_estoque] ? q.tipo_estoque : PADROES.tipo_estoque,
		data_inicial: inicio,
		data_final: dataFinal,
		tipo_mvto: TIPOS_MOVIMENTO[q.tipo_mvto] ? q.tipo_mvto : '',
		somente_movimentados: String(q.somente_movimentados).toUpperCase() === 'S',
		transacoes,
		series: lista(q.series),
		agrupar: pe.AGRUPAMENTOS[q.agrupar] ? q.agrupar : PADROES.agrupar,
		abrir: texto(q.abrir).slice(0, 40),
		codigos: lista(q.codigos),
	};
}

/* ---------------------------------------------------------------- setores, tabelas, transações */

/** Setores liberados ao usuário (empresas liberadas e setores vinculados), da empresa escolhida. */
async function setoresLiberados(req, filial = 0) {
	const base = await movimentacao.comum.lerFiltros({ filial: filial || '' }, req.userId);
	if (!base.setores.length) return [];
	const linhas = await consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial, s.EST_ATUAL est_atual, s.ATIVO ativo,
			COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa
		FROM ${PRINCIPAL}.setores s LEFT JOIN ${PRINCIPAL}.empresas e ON e.FILIAL = s.FILIAL
		WHERE s.CODIGO IN (:setores) ORDER BY s.FILIAL, s.NOME`, { setores: base.setores });
	return linhas.map((s) => ({
		codigo: numero(s.codigo), nome: s.nome || `Setor ${s.codigo}`, filial: numero(s.filial), empresa: s.empresa || '',
		compoe_atual: s.est_atual === 'X' && s.ativo !== 'N', ativo: s.ativo !== 'N',
	}));
}

/** Setores do filtro: os escolhidos que o usuário pode ver (sem escolha: todos os liberados da empresa). */
async function setoresDoFiltro(req, f) {
	const liberados = await setoresLiberados(req, f.filial);
	if (!f.setores.length) return liberados;
	const escolhidos = new Set(f.setores);
	return liberados.filter((s) => escolhidos.has(s.codigo));
}

/** Tabelas de preço que o usuário pode ver (as do vendedor; supervisor todas) e a padrão dele (GetTabPadraoVend). */
async function tabelasDoUsuario(req) {
	const supervisor = req.restrito || helper.ehSupervisor(req.supervisor);
	const todas = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, PADRAO padrao FROM ${PUBLICO}.tab_precos ORDER BY CODIGO DESC`).catch(() => []);
	const dele = await consultar(`SELECT COD_TABELA tabela, PADRAO padrao FROM ${PUBLICO}.tabprecos_vendedor WHERE VENDEDOR = :u`, { u: numero(req.userId) }).catch(() => []);
	const codigosDele = new Set(dele.map((d) => numero(d.tabela)));
	let tabelas = supervisor ? todas : todas.filter((t) => codigosDele.has(numero(t.codigo)));
	const padraoDele = dele.find((d) => d.padrao === 'S');
	const padraoSistema = todas.find((t) => t.padrao === 'S');
	const padrao = numero(padraoDele && padraoDele.tabela) || numero(padraoSistema && padraoSistema.codigo) || numero(todas[0] && todas[0].codigo);
	// Sem tabela vinculada: a padrão (como o desktop, que mostrava só o código dela)
	if (!tabelas.length && padrao) tabelas = todas.filter((t) => numero(t.codigo) === padrao);
	return { padrao, tabelas: tabelas.map((t) => ({ codigo: numero(t.codigo), descricao: t.descricao || `Tabela ${t.codigo}` })) };
}

/** Transações das empresas liberadas (as do desktop: fora L e H) e séries. Padrão das vendas: as do BI (senão as de venda). */
async function transacoesESeries(req, filial = 0) {
	const condFilial = await filiais.condicao(req, 'FILIAL');
	const daEmpresa = filial ? ' AND FILIAL = :filial' : '';
	const [transacoes, series] = await Promise.all([
		consultar(`SELECT FILIAL filial, CODIGO codigo, TRIM(NOME) nome, TIPO tipo, ENT_SAI ent_sai, GERAR_BI bi FROM ${PRINCIPAL}.transacoes
			WHERE TIPO NOT IN ('L', 'H')${condFilial}${daEmpresa} ORDER BY FILIAL, NOME`, { filial }).catch(() => []),
		consultar(`SELECT FILIAL filial, CODIGO codigo, TRIM(NOME) nome FROM ${PRINCIPAL}.series WHERE 1 = 1${condFilial}${daEmpresa} ORDER BY FILIAL, NOME`, { filial }).catch(() => []),
	]);
	const lista_ = transacoes.map((t) => ({
		valor: `${numero(t.filial)}:${numero(t.codigo)}`, filial: numero(t.filial), codigo: numero(t.codigo), nome: t.nome || `Transação ${t.codigo}`,
		tipo: t.tipo, ent_sai: t.ent_sai, bi: t.bi === 'S',
	}));
	const bi = lista_.filter((t) => t.bi);
	const padrao = (bi.length ? bi : lista_.filter((t) => t.tipo === 'V')).map((t) => t.valor);
	return { transacoes: lista_, series: series.map((s) => ({ codigo: numero(s.codigo), filial: numero(s.filial), nome: s.nome || `Série ${s.codigo}` })), padrao };
}

/** Casas decimais da quantidade e do valor unitário (empresa escolhida ou a do login). */
async function casasDecimais(filial = 0) {
	let e = null;
	try {
		if (filial) [e] = await consultar(`SELECT DECIMAL_PROD_QTDE, DECIMAL_PROD_UNIT FROM ${PRINCIPAL}.empresas WHERE FILIAL = :filial`, { filial });
		else e = await empresaDoLogin();
	} catch (erro) { e = null; }
	const ler = (v, padrao) => {
		const n = v === null || v === undefined || String(v).trim() === '' ? NaN : parseInt(v, 10);
		return Number.isFinite(n) && n >= 0 ? Math.min(n, 7) : padrao;
	};
	return { quantidade: ler(e && e.DECIMAL_PROD_QTDE, 3), unitario: ler(e && e.DECIMAL_PROD_UNIT, 2) };
}

/* ---------------------------------------------------------------- leituras agregadas */

const NOME_FORN = (a) => `IF(${a}.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(${a}.NOME_FANTASIA), TRIM(${a}.RAZAO_SOCIAL))`;

/** Cadastro de todos os produtos, com o preço da tabela escolhida (por unidade base). */
function lerProdutos(tabela) {
	return consultar(`SELECT P.CODIGO codigo, TRIM(P.DESCRICAO) descricao, TRIM(P.NUM_FABRICANTE) barras, TRIM(P.NUM_ORIGINAL) id1, TRIM(P.OUTRO_COD) id2,
			IF(P.ATIVO = 'N', 'N', 'S') ativo, P.TIPO tipo, P.GRUPO grupo, P.SUBGRUPO subgrupo, P.MARCA marca, P.CATEGORIA categoria,
			P.ULT_FORNECEDOR ult_fornecedor, P.ULT_COMPRA ult_compra, P.CUSTO_MEDIO custo_medio, P.ULT_CUSTO ult_custo,
			P.ESTOQUE_MIN estoque_min, P.PESO peso, P.CLASS_FISCAL class_fiscal, TRIM(P.CEST) cest, P.DATA_CADASTRO data_cadastro,
			TRIM(CF.NCM) ncm, TRIM(CF.DESCRICAO) ncm_descricao, TRIM(G.NOME) grupo_nome, TRIM(SG.DESCRICAO) subgrupo_nome,
			TRIM(M.DESCRICAO) marca_nome, TRIM(CA.DESCRICAO) categoria_nome, ${NOME_FORN('F')} ult_fornecedor_nome,
			PT.PRECO preco, IF(EXISTS (SELECT 1 FROM ${PUBLICO}.fotos_prod FP WHERE FP.PRODUTO = P.CODIGO), 'S', 'N') foto
		FROM ${PUBLICO}.cad_prod P
		LEFT JOIN ${PUBLICO}.class_fiscal CF ON CF.CODIGO = P.CLASS_FISCAL AND P.CLASS_FISCAL <> 0
		LEFT JOIN ${PUBLICO}.cad_pgru G ON G.CODIGO = P.GRUPO
		LEFT JOIN ${PUBLICO}.subgrupos SG ON SG.COD_GRUPO = P.GRUPO AND SG.CODIGO = P.SUBGRUPO AND P.SUBGRUPO <> 0
		LEFT JOIN ${PUBLICO}.cad_pmar M ON M.CODIGO = P.MARCA
		LEFT JOIN ${PUBLICO}.cad_categ CA ON CA.CODIGO = P.CATEGORIA
		LEFT JOIN ${PUBLICO}.cad_forn F ON F.CODIGO = P.ULT_FORNECEDOR AND P.ULT_FORNECEDOR <> 0
		LEFT JOIN ${PUBLICO}.prod_tabprecos PT ON PT.TABELA = :tabela AND PT.PRODUTO = P.CODIGO AND PT.LIG_PROD_REFERENCIA = 0
		WHERE P.CODIGO <> 0`, { tabela: tabela || 0 });
}

/** Unidades de cada produto: base (fator 1; sem ela, a primeira), padrão de entrada e de saída ({ sigla, fator }). */
async function lerUnidades() {
	const linhas = await consultar(`SELECT PRODUTO produto, TRIM(SIGLA) sigla, FATOR_QTDE fator, PADR_ENT ent, PADR_SAI sai, ITEM item
		FROM ${PUBLICO}.unid_prod ORDER BY PRODUTO, ITEM`);
	const mapa = new Map();
	for (const l of linhas) {
		const p = numero(l.produto);
		const u = mapa.get(p) || {};
		const atual = { sigla: l.sigla || '', fator: numero(l.fator) > 0 ? numero(l.fator) : 1 };
		if (!u.primeira) u.primeira = atual;
		if (!u.base && Math.abs(atual.fator - 1) < 1e-7) u.base = atual;
		if (!u.entrada && l.ent === 'S') u.entrada = atual;
		if (!u.saida && l.sai === 'S') u.saida = atual;
		mapa.set(p, u);
	}
	return mapa;
}

/** Estoque atual: setores escolhidos que compõem o estoque atual (setor ativo com "Estoque atual" marcado). */
async function estoqueAtual(setores) {
	const codigos = setores.filter((s) => s.compoe_atual).map((s) => s.codigo);
	if (!codigos.length) return new Map();
	const linhas = await consultar(`SELECT ps.PRODUTO produto, SUM(${unidadesEstoque.sql.saldoBase('ps', 'ups')}) qtd
		FROM ${PRINCIPAL}.prod_setor ps LEFT JOIN ${PUBLICO}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
		WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores) GROUP BY ps.PRODUTO`, { setores: codigos });
	return new Map(linhas.map((l) => [numero(l.produto), numero(l.qtd)]));
}

/** Local do produto no setor (só com um setor no filtro, como o desktop). */
async function locais(setores) {
	if (setores.length !== 1) return new Map();
	const linhas = await consultar(`SELECT PRODUTO produto, TRIM(LOCAL_PRODUTO) local FROM ${PRINCIPAL}.prod_setor
		WHERE SETOR = :setor AND LIG_COD_REFERENCIA = 0 AND TRIM(COALESCE(LOCAL_PRODUTO, '')) <> ''`, { setor: setores[0].codigo });
	return new Map(linhas.map((l) => [numero(l.produto), l.local]));
}

/**
 * Estoque inventariado (funEstoqueInventario do desktop), por empresa dos setores: quantidade do último inventário
 * encerrado da empresa + notas fiscais depois dele (série que gera, faturamento não cancelado, CFOP marcado para
 * considerar no inventário), só dos setores escolhidos. Sem inventário: as notas do último ano. Com várias empresas,
 * soma as empresas (o desktop zerava com "todas").
 */
async function estoqueInventario(setores) {
	const mapa = new Map();
	const porFilial = new Map();
	for (const s of setores) {
		if (!porFilial.has(s.filial)) porFilial.set(s.filial, []);
		porFilial.get(s.filial).push(s.codigo);
	}
	if (!porFilial.size) return mapa;
	const somar = (p, v) => mapa.set(numero(p), (mapa.get(numero(p)) || 0) + numero(v));
	const inventarios = await consultar(`SELECT FILIAL filial, CODIGO codigo, DATE_FORMAT(DATA_FINAL, '%Y-%m-%d') data_final FROM ${PRINCIPAL}.inventarios
		WHERE FILIAL IN (:filiais) AND SITUACAO <> 'A' AND DATA_FINAL < CURDATE() ORDER BY DATA_FINAL DESC, CODIGO DESC`, { filiais: [...porFilial.keys()] }).catch(() => []);
	const ultimo = new Map();
	for (const i of inventarios) if (!ultimo.has(numero(i.filial))) ultimo.set(numero(i.filial), i);

	const umAnoAtras = (() => { const d = new Date(`${hoje()}T12:00:00`); d.setFullYear(d.getFullYear() - 1); return d.toLocaleDateString('sv-SE'); })();
	const diaSeguinte = (iso) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + 1); return d.toLocaleDateString('sv-SE'); };

	await Promise.all([...porFilial.entries()].map(async ([filial, codigos]) => {
		const inv = ultimo.get(filial);
		if (inv) {
			const itens = await consultar(`SELECT PRODUTO produto, QUANTIDADE qtd FROM ${PRINCIPAL}.itens_inventario WHERE FILIAL = :filial AND INVENTARIO = :inventario`,
				{ filial, inventario: numero(inv.codigo) });
			for (const l of itens) somar(l.produto, l.qtd);
		}
		const inicio = inv && inv.data_final ? diaSeguinte(inv.data_final) : umAnoAtras;
		const notas = await consultar(`SELECT M.PRODUTO produto, SUM(IF(T.ENT_SAI = 'E', 1, -1) * M.QUANTIDADE) qtd
			FROM ${PRINCIPAL}.mvto_produtos M
			JOIN ${PRINCIPAL}.cad_nf N ON N.CODIGO = M.CHAVE_MVTO
			JOIN ${PRINCIPAL}.series S ON S.CODIGO = N.SERIE
			JOIN ${PRINCIPAL}.transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
			WHERE M.TIPO = 'F' AND M.CANCELADA = 'N' AND N.FILIAL = :filial AND S.GERAR = 'S' AND M.SETOR IN (:setores)
				AND N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND CURDATE()
				AND SUBSTRING(M.CFOP, -3) IN (SELECT R.CFOP FROM ${PUBLICO}.regras_cfop R WHERE R.ENT_SAI = T.ENT_SAI AND R.CONSID_INVENT = 'S')
			GROUP BY M.PRODUTO`, { filial, setores: codigos, inicio });
		for (const l of notas) somar(l.produto, l.qtd);
	}));
	return mapa;
}

/**
 * Movimentos do período por produto (unidade base): saldo anterior (tudo antes da data inicial), entradas e saídas do
 * período e o líquido de cada tipo de movimento (pe.MOVIMENTOS_POR_TIPO, o antigo relatório 056), todos do tipo escolhido
 * (sem tipo: todos). Movimentos cancelados e os que não mexem no estoque ficam fora.
 */
async function movimentosDoPeriodo(setores, f) {
	if (!setores.length) return new Map();
	const tipo = f.tipo_mvto ? ' AND m.TIPO = :tipo' : '';
	// Líquido de cada tipo no período (entradas − saídas); "outros" = os tipos fora da lista. Só constantes do catálogo.
	const listados = Object.values(pe.MOVIMENTOS_POR_TIPO).flatMap((t) => t.tipos || []);
	const lista = (tipos) => tipos.map((t) => `'${t}'`).join(', ');
	const porTipo = Object.entries(pe.MOVIMENTOS_POR_TIPO).map(([chave, t]) => {
		const cond = t.tipos ? `m.TIPO IN (${lista(t.tipos)})` : `m.TIPO NOT IN (${lista(listados)})`;
		return `SUM(IF(m.DATA_MVTO >= :inicio AND ${cond}, IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE, 0)) ${chave}`;
	}).join(',\n\t\t\t');
	const linhas = await consultar(`SELECT m.PRODUTO produto,
			SUM(IF(m.DATA_MVTO < :inicio, IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE, 0)) anterior,
			SUM(IF(m.DATA_MVTO >= :inicio AND m.ENT_SAI = 'E', m.QUANTIDADE, 0)) entradas,
			SUM(IF(m.DATA_MVTO >= :inicio AND m.ENT_SAI = 'S', m.QUANTIDADE, 0)) saidas,
			SUM(m.DATA_MVTO >= :inicio) movimentos,
			${porTipo}
		FROM ${PRINCIPAL}.mvto_produtos m
		WHERE m.SETOR IN (:setores) AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S') AND m.DATA_MVTO <= :fim${tipo}
		GROUP BY m.PRODUTO`, { setores: setores.map((s) => s.codigo), inicio: f.data_inicial, fim: f.data_final, tipo: f.tipo_mvto });
	return new Map(linhas.map((l) => [numero(l.produto), l]));
}

/**
 * Vendas do período (SqlMovProdutos do desktop): notas faturadas (TIPO F) das transações e séries escolhidas, nos
 * setores do filtro; nota de saída soma e de entrada (devolução) subtrai. Quantidade na unidade base; custo = último
 * custo gravado no movimento × quantidade. Corrigido do desktop: notas canceladas ficam fora e a quantidade não é
 * multiplicada pelo número de unidades do produto.
 */
async function vendasDoPeriodo(setores, f) {
	if (!setores.length || !f.transacoes_efetivas.length) return new Map();
	const serie = f.series.length ? ' AND CN.SERIE IN (:series)' : '';
	const sinal = `IF(T.ENT_SAI = 'S', 1, -1)`;
	const linhas = await consultar(`SELECT m.PRODUTO produto,
			SUM(${sinal} * m.QUANTIDADE) quantidade, SUM(${sinal} * m.TOTAL) total, SUM(${sinal} * m.VALOR_DESCONTO) descontos,
			SUM(${sinal} * m.ULT_CUSTO * m.QUANTIDADE) custo
		FROM ${PRINCIPAL}.mvto_produtos m
		JOIN ${PRINCIPAL}.cad_nf CN ON CN.CODIGO = m.CHAVE_MVTO
		JOIN ${PRINCIPAL}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
		WHERE m.TIPO = 'F' AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S') AND m.DATA_MVTO BETWEEN :inicio AND :fim
			AND m.SETOR IN (:setores) AND CONCAT(CN.FILIAL, ':', CN.TRANSACAO) IN (:transacoes)${serie}
		GROUP BY m.PRODUTO`, {
		setores: setores.map((s) => s.codigo), inicio: f.data_inicial, fim: f.data_final, transacoes: f.transacoes_efetivas, series: f.series,
	});
	return new Map(linhas.map((l) => [numero(l.produto), l]));
}

/** Monta a linha do relatório (campos da grid, do filtro avançado e da exportação). */
function montarLinha(p, u, c) {
	const unidades = {
		unidade_base: (u && (u.base || u.primeira) && (u.base || u.primeira).sigla) || '',
		unidade_entrada: u && u.entrada, unidade_saida: u && u.saida,
	};
	const comp = (c.posicao && c.posicao.componentes) || {};
	const mov = c.movimentos || {};
	const vend = c.vendas || {};
	const n = pe.numerosDoProduto(
		{ ...unidades, preco: p.preco, custo_medio: p.custo_medio, ult_custo: p.ult_custo, peso: p.peso, estoque_min: p.estoque_min },
		{
			estoque_atual: c.atual, estoque_geral: comp.estoque_geral, estoque_real: c.posicao ? c.posicao.estoque_real : 0,
			estoque_inventario: c.inventario, a_receber: comp.compra, pedidos_venda: comp.venda,
			saldo_anterior: mov.anterior, entradas: mov.entradas, saidas: mov.saidas, venda_quantidade: vend.quantidade,
			...Object.fromEntries(Object.keys(pe.MOVIMENTOS_POR_TIPO).map((k) => [k, mov[k]])),
		},
		{ venda_total: vend.total, venda_descontos: vend.descontos, venda_custo: vend.custo },
		c.unidade,
	);
	return {
		produto: numero(p.codigo),
		descricao: p.descricao || `Produto ${p.codigo}`,
		codigo_barras: p.barras || '',
		identificacao_1: p.id1 || '',
		identificacao_2: p.id2 || '',
		ativo: p.ativo,
		tipo: p.tipo === null || p.tipo === undefined ? null : numero(p.tipo),
		tipo_nome: nomeTipo(p.tipo),
		grupo: numero(p.grupo), grupo_nome: p.grupo_nome || '',
		subgrupo: numero(p.subgrupo), subgrupo_nome: p.subgrupo_nome || '',
		marca: numero(p.marca), marca_nome: p.marca_nome || '',
		categoria: numero(p.categoria), categoria_nome: p.categoria_nome || '',
		ult_fornecedor: numero(p.ult_fornecedor), ult_fornecedor_nome: p.ult_fornecedor_nome || '',
		class_fiscal: numero(p.class_fiscal), ncm: p.ncm || '', ncm_descricao: p.ncm_descricao || '', cest: p.cest || '',
		ult_compra: dataIso(p.ult_compra),
		data_cadastro: dataIso(p.data_cadastro),
		foto: p.foto === 'S' ? 'S' : 'N',
		local: c.local || '',
		setor_nome: c.setor_nome || '',
		movimentou: numero(mov.movimentos) > 0 ? 'S' : 'N',
		// Com estoque, pedido, movimento ou venda nos setores (o resumo por setor conta só esses)
		no_setor: Object.values(comp).some((v) => Math.abs(numero(v)) > 1e-7) || numero(c.atual) !== 0 || numero(mov.movimentos) > 0
			|| Math.abs(numero(mov.anterior)) > 1e-7 || numero(vend.quantidade) !== 0,
		...n,
	};
}

/* ---------------------------------------------------------------- cache e universo */

let cacheMapa = null;
const cache = () => {
	if (!cacheMapa) cacheMapa = bancoEmpresa.porEmpresa(() => new Map());
	return cacheMapa();
};
const SEGUNDOS_CACHE = 60;

/** Transações das vendas: as escolhidas (só as liberadas) ou o padrão (BI, senão as de venda). */
async function transacoesEfetivas(req, f) {
	const { transacoes, padrao } = await transacoesESeries(req, f.filial);
	if (!f.transacoes.length) return padrao;
	const liberadas = new Set(transacoes.map((t) => t.valor));
	return f.transacoes.filter((t) => liberadas.has(t));
}

/**
 * Todos os produtos já com os números (cache de 60 s por usuário e pelos filtros que mudam as consultas).
 * setoresFixos: para o agrupamento por setor (um universo por setor).
 */
async function universo(req, f, setoresFixos = null) {
	const setores = setoresFixos || await setoresDoFiltro(req, f);
	const chave = JSON.stringify([req.userId, setores.map((s) => s.codigo), f.data_inicial, f.data_final, f.tipo_mvto, f.transacoes_efetivas, f.series, f.tabela, f.unidade]);
	const mapa = cache();
	const guardado = mapa.get(chave);
	if (guardado && Date.now() - guardado.em < SEGUNDOS_CACHE * 1000) return guardado.valor;
	for (const [k, v] of mapa) if (Date.now() - v.em > SEGUNDOS_CACHE * 1000) mapa.delete(k);

	const inicio = Date.now();
	const codigos = setores.map((s) => s.codigo);
	const vazio = Promise.resolve(new Map());
	const formula = await movimentacao.estoqueReal.lerFormula();
	const [produtos, unidades, posicao, atual, inventario, movimentos, vendas, local] = await Promise.all([
		lerProdutos(f.tabela),
		lerUnidades(),
		codigos.length ? movimentacao.estoqueReal.calcularPosicao({ setores: codigos, produto: null, produtos: [] }, formula) : vazio,
		estoqueAtual(setores),
		codigos.length ? estoqueInventario(setores) : vazio,
		movimentosDoPeriodo(setores, f),
		vendasDoPeriodo(setores, f),
		locais(setores),
	]);
	const setorNome = setores.length === 1 ? setores[0].nome : '';
	const linhas = produtos.map((p) => {
		const c = numero(p.codigo);
		return montarLinha(p, unidades.get(c), {
			posicao: posicao.get(c), atual: atual.get(c) || 0, inventario: inventario.get(c) || 0,
			movimentos: movimentos.get(c), vendas: vendas.get(c), local: local.get(c), setor_nome: setorNome, unidade: f.unidade,
		});
	});
	const valor = { linhas, setores, formula: formula.componentes.filter((x) => x.ativo).map(({ nome, sinal }) => ({ nome, sinal })), ms: Date.now() - inicio };
	mapa.set(chave, { em: Date.now(), valor });
	return valor;
}

/** Filtros da tela sobre os produtos (cadastro, tipos, classificação, situação do estoque, movimento, texto, marcados). */
function filtrar(linhas, f) {
	const termos = semAcento(f.texto).split(/\s+/).filter(Boolean);
	const codigos = f.codigos.length ? new Set(f.codigos) : null;
	const tipos = f.tipos.length ? new Set(f.tipos) : null;
	return linhas.filter((l) => {
		if (codigos && !codigos.has(l.produto)) return false;
		if (f.cadastro === 'ativos' && l.ativo !== 'S') return false;
		if (f.cadastro === 'inativos' && l.ativo === 'S') return false;
		if (tipos && !tipos.has(l.tipo)) return false;
		if (f.grupo.length && !f.grupo.includes(l.grupo)) return false;
		if (f.subgrupo.length && !f.subgrupo.includes(`${l.grupo}:${l.subgrupo}`)) return false;
		if (f.marca.length && !f.marca.includes(l.marca)) return false;
		if (f.categoria.length && !f.categoria.includes(l.categoria)) return false;
		if (f.fornecedor.length && !f.fornecedor.includes(l.ult_fornecedor)) return false;
		if (f.ncm.length && !f.ncm.includes(l.class_fiscal)) return false;
		if (f.somente_movimentados && l.movimentou !== 'S') return false;
		if (!pe.entraNaSituacao(l, f)) return false;
		if (termos.length) {
			const alvo = semAcento([l.produto, l.descricao, l.identificacao_1, l.identificacao_2, l.codigo_barras].join(' '));
			if (!termos.every((t) => alvo.includes(t))) return false;
		}
		return true;
	});
}

function ordenar(linhas, q, padrao = 'descricao') {
	let campo = padrao;
	let dir = 1;
	try {
		const [o] = JSON.parse(q.ordem || '[]');
		if (o && (filtrosPlanilha.ORDENS().has(o.campo) || ['nome', 'produtos'].includes(o.campo))) { campo = o.campo; dir = String(o.ordem).toLowerCase() === 'desc' ? -1 : 1; }
	} catch (e) { /* ordem inválida: a padrão */ }
	const valor = (l) => {
		const v = l[campo];
		if (v === null || v === undefined || v === '') return null;
		return typeof v === 'string' ? v.toLocaleLowerCase('pt-BR') : v;
	};
	return [...linhas].sort((a, b) => {
		// No resumo, "Sem ..." (chave 0) sempre no fim
		if (a.chave !== undefined && (a.chave === '0') !== (b.chave === '0')) return a.chave === '0' ? 1 : -1;
		const x = valor(a);
		const y = valor(b);
		if (x === null && y === null) return (a.produto || 0) - (b.produto || 0);
		if (x === null) return 1;
		if (y === null) return -1;
		const r = typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y, 'pt-BR') : (x < y ? -1 : x > y ? 1 : 0);
		return r * dir || (a.produto || 0) - (b.produto || 0);
	});
}

/** Aplica os filtros da tela e o avançado a um universo. */
async function aplicarFiltros(req, linhas, f, q) {
	let saida = filtrar(linhas, f);
	if (q.avancado) {
		const filtro = avaliador(q.avancado, filtrosPlanilha.campos(), { permitido: await filtrosPlanilha.permitido(req) });
		saida = saida.filter(filtro);
	}
	return saida;
}

/** Resumo por setor: o universo de cada setor (até 3 ao mesmo tempo) com os filtros da tela. */
async function resumoPorSetor(req, f, q) {
	const setores = await setoresDoFiltro(req, f);
	const resultado = [];
	for (let i = 0; i < setores.length; i += 3) {
		const parte = await Promise.all(setores.slice(i, i + 3).map(async (s) => {
			const { linhas } = await universo(req, f, [s]);
			const doSetor = (await aplicarFiltros(req, linhas, f, q)).filter((l) => l.no_setor);
			// O inventário é da empresa, não do setor: no resumo por setor não é somado
			return { chave: String(s.codigo), nome: `${s.nome}${s.empresa ? ` (${s.empresa})` : ''}`, ...pe.somar(doSetor), estoque_inventario: null };
		}));
		resultado.push(...parte);
	}
	return { grupos: resultado, setores };
}

/**
 * Resultado da tela: lista de produtos (sem agrupamento ou com "abrir" um grupo) ou o resumo agrupado.
 * Lança ErroFiltro (422).
 */
async function resultado(req, q) {
	const f = lerFiltros(q);
	f.transacoes_efetivas = await transacoesEfetivas(req, f);
	// Tabela de preço: só as do usuário; sem escolha (ou outra), a padrão dele
	const { tabelas, padrao } = await tabelasDoUsuario(req);
	if (!tabelas.some((t) => t.codigo === f.tabela)) f.tabela = padrao;
	const verCustos = await pode(req, 'custos');
	const limparCustos = (x) => (verCustos ? x : pe.semCustos(x));

	// "Abrir" um setor do resumo = só aquele setor
	if (f.agrupar === 'setor' && f.abrir) {
		const s = inteiro(f.abrir);
		if (s) f.setores = f.setores.length ? f.setores.filter((c) => c === s) : [s];
	}

	if (f.agrupar !== 'nenhum' && !f.abrir) {
		let grupos;
		let setores;
		let formula = [];
		let ms = 0;
		const inicio = Date.now();
		if (f.agrupar === 'setor') {
			({ grupos, setores } = await resumoPorSetor(req, f, q));
			grupos = grupos.filter((g) => g.produtos > 0);
		} else {
			const u = await universo(req, f);
			({ setores, formula } = u);
			grupos = pe.resumoPorGrupo(await aplicarFiltros(req, u.linhas, f, q), f.agrupar);
		}
		ms = Date.now() - inicio;
		const total = pe.somar([]);
		for (const g of grupos) {
			total.produtos += g.produtos;
			for (const k of pe.SOMAS) total[k] = pe.arred(numero(total[k]) + numero(g[k]), 7);
			total.positivos += g.positivos; total.negativos += g.negativos; total.zerados += g.zerados;
		}
		Object.assign(total, pe.lucroDasVendas(total));
		if (f.agrupar === 'setor') total.estoque_inventario = null;
		return { f, modo: 'resumo', linhas: ordenar(grupos.map(limparCustos), q, 'nome'), totais: limparCustos(total), setores, formula, verCustos, ms };
	}

	const u = await universo(req, f);
	let linhas = await aplicarFiltros(req, u.linhas, f, q);
	if (f.abrir && f.agrupar !== 'setor') linhas = linhas.filter((l) => pe.chaveDoGrupo(l, f.agrupar) === f.abrir);
	return { f, modo: 'produtos', linhas: ordenar(linhas.map(limparCustos), q), totais: limparCustos(pe.somar(linhas)), setores: u.setores, formula: u.formula, verCustos, ms: u.ms };
}

/* ---------------------------------------------------------------- rotas */

/** GET /planilha_estoque */
async function index(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const r = await resultado(req, req.query);
		if (String(req.query.somente_total) === '1') return res.json({ total: r.linhas.length });
		const limit = req.query.limit === undefined ? 50 : parseInt(req.query.limit, 10);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const pagina = limit > 0 ? r.linhas.slice(offset, offset + Math.min(limit, 500)) : r.linhas;
		const nomeGrupo = r.f.abrir && r.f.agrupar !== 'nenhum'
			? (r.f.agrupar === 'setor' ? (r.setores[0] && r.setores[0].nome) : (pagina[0] ? pe.resumoPorGrupo([pagina[0]], r.f.agrupar)[0].nome : ''))
			: '';
		res.json({
			total: r.linhas.length,
			modo: r.modo,
			totais: r.totais,
			contexto: {
				agrupar: r.f.agrupar, agrupar_nome: pe.AGRUPAMENTOS[r.f.agrupar], abrir: r.f.abrir, abrir_nome: nomeGrupo || '',
				unidade: r.f.unidade, unidade_nome: pe.UNIDADES[r.f.unidade], ver_custos: r.verCustos, ms: r.ms,
				data_inicial: r.f.data_inicial, data_final: r.f.data_final, tabela: r.f.tabela,
				um_setor: r.setores.length === 1, formula: r.formula,
				transacoes: r.f.transacoes_efetivas,
				setores: r.setores.map(({ codigo, nome, empresa }) => ({ codigo, nome, empresa })),
			},
			data: pagina,
		});
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao montar a planilha do estoque geral:', erro);
		res.status(500).json({ message: 'Não foi possível montar a planilha do estoque geral agora. Tente novamente.' });
	}
}

/** GET /planilha_estoque/opcoes */
async function opcoes(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const filial = inteiro(req.query.filial);
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [setores, tabelas, ts, casas, rotulos, verCustos, empresas] = await Promise.all([
			setoresLiberados(req, 0), tabelasDoUsuario(req), transacoesESeries(req, filial), casasDecimais(filial), filtrosPlanilha.rotulos(),
			pode(req, 'custos'),
			consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ, RAZAO_SOCIAL) nome FROM ${PRINCIPAL}.empresas
				WHERE COALESCE(ATIVO, 'S') <> 'N'${condFilial} ORDER BY FILIAL`).catch(() => []),
		]);
		res.json({
			setores, empresas: empresas.map((e) => ({ codigo: numero(e.codigo), nome: e.nome })),
			tabelas: tabelas.tabelas, tabela_padrao: tabelas.padrao,
			transacoes: ts.transacoes, series: ts.series, transacoes_padrao: ts.padrao,
			padroes: { ...PADROES, data_inicial: `${hoje().slice(0, 8)}01`, data_final: hoje() },
			agrupamentos: pe.AGRUPAMENTOS, situacoes_estoque: pe.SITUACOES_ESTOQUE, tipos_estoque: pe.TIPOS_ESTOQUE,
			situacoes_cadastro: pe.SITUACOES_CADASTRO, unidades: pe.UNIDADES, tipos_movimento: TIPOS_MOVIMENTO,
			tipos_produto: Object.entries(TIPOS_PRODUTO).map(([valor, nome]) => ({ valor: Number(valor), nome })),
			casas, rotulos, permissoes: { custos: verCustos },
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções da planilha do estoque geral:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

module.exports = {
	index, opcoes, catalogo: filtrosPlanilha.catalogo, lerFiltros, filtrar, ordenar, PADROES, TIPOS_MOVIMENTO,
	// usados também pelo relatório Produtos nos setores (controllers/compra/produtos_setores.js)
	setoresLiberados, tabelasDoUsuario, casasDecimais,
	// usada pela mala direta de faturamentos (services/mala_direta/faturamentos)
	transacoesESeries,
};
