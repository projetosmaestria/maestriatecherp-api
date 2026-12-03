const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { empresaDoLogin } = require('../../utils/parametros_cliente');
const { ErroFiltro } = require('../../utils/filtro_avancado');
const { avaliador } = require('../../utils/filtro_avancado_memoria');
const unidades = require('../../services/estoque/unidades');
const psm = require('../../services/vendas/produtos_sem_movimento');
const movimentacao = require('../compra/movimentacao_estoque');
const filtrosSemMov = require('./produtos_sem_movimento_filtros');

/*
 * Vendas > Relatórios gerenciais > Produtos sem movimentação (SAX Web; desktop
 * _Shared/forms_relatorio/u_relProdutosSemMovimentacao.pas, que não tinha permissão: 1044 criada pelo SAX Web).
 * Produtos com giro no período igual ou abaixo do mínimo: vendas × 100 ÷ (estoque anterior + compras). As contas ficam
 * em services/vendas/produtos_sem_movimento.js; decisões de 02/12/2026 em api/docs/estoque/produtos_sem_movimento.md.
 *
 *   GET /produtos_sem_movimento            lista (1044.01): texto, filial, setor, dias (30), data_inicial,
 *                                          data_final (hoje), giro_minimo (0 a 100, padrão 10), estoque (todas |
 *                                          positivo | zerado | negativo), cadastro (ativos | inativos | todos),
 *                                          marca (1,2), grupo (1,2), subgrupo (g:s,...), agrupar (nenhum | marca |
 *                                          grupo | subgrupo), codigos (1,2: os marcados na grid), avancado, colunas,
 *                                          ordem, offset, limit (-1 = todos), somente_total=1
 *   GET /produtos_sem_movimento/opcoes     empresas, setores, padrões, casas decimais, rótulos e permissões da tela
 *   GET /produtos_sem_movimento/filtros    catálogo do filtro avançado (produtos_sem_movimento_filtros.js)
 *
 * Sem tabela própria e só leitura (sem auditoria; o desktop grava produto_saldoant, o SAX Web não). Os números de
 * todos os produtos são somados no banco em três consultas agregadas (movimentos, notas e estoque) e ficam 60 s em
 * cache por usuário, empresa, setor e período: giro mínimo, situação do estoque, cadastro, marca, grupo, texto, filtro
 * avançado, agrupamento, paginação e exportação são aplicados em memória.
 *
 * Visibilidade: movimentos e estoque só dos setores das empresas liberadas ao usuário (e dos setores vinculados a ele),
 * da empresa e do setor escolhidos (movimentacao_estoque.comum.lerFiltros). Custos e valor parado só com 009.11.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const lista = (v) => [...new Set(String(v ?? '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0))];
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const dataIso = (v) => {
	if (!v) return '';
	const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};
const hoje = () => {
	const d = new Date();
	return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const texto = (v) => String(v ?? '').trim();
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Aba Venda e Faturamento > Relatório Gerencial > 1044 - Relatório de produtos sem movimentação
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const PERMISSAO = {
	consultar: { codigo: '1044.01', nome: 'Consultar', item: 'Relatório Gerencial &gt; 1044 - Relatório de produtos sem movimentação' },
	custos: { codigo: '009.11', nome: 'Visualizar custos', item: 'Cadastros &gt; Produtos &gt; 009 - Cadastro' },
};
const mensagemPermissao = (acao, p) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const pode = (req, chave) => helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId);
async function exigir(req, res) {
	if (await pode(req, 'consultar')) return true;
	res.status(403).json({ message: mensagemPermissao('consultar o relatório de produtos sem movimentação', PERMISSAO.consultar), permissao: PERMISSAO.consultar.codigo });
	return false;
}

const PADROES = { dias: 30, giro_minimo: 10, estoque: 'todas', cadastro: 'ativos', agrupar: 'nenhum' };

/**
 * Filtros da tela (fora o avançado e a paginação). Lança ErroFiltro (422) com giro mínimo fora de 0 a 100 ou período
 * acima de 10 anos.
 */
function lerFiltros(q = {}) {
	const dataFinal = dataValida(q.data_final) || hoje();
	const diasInformados = inteiro(q.dias);
	const dias = Math.min(diasInformados || PADROES.dias, 3660);
	let dataInicial = dataValida(q.data_inicial) || psm.dataInicialPorDias(dataFinal, dias);
	let fim = dataFinal;
	if (dataInicial > fim) [dataInicial, fim] = [fim, dataInicial];
	if (Date.parse(fim) - Date.parse(dataInicial) > 3660 * 86400000) throw new ErroFiltro('O período pode ter no máximo 10 anos.');

	let giroMinimo = PADROES.giro_minimo;
	if (q.giro_minimo !== undefined && String(q.giro_minimo).trim() !== '') {
		giroMinimo = Number(String(q.giro_minimo).replace(',', '.'));
		if (!Number.isFinite(giroMinimo) || giroMinimo < 0 || giroMinimo > 100) throw new ErroFiltro('Informe o % mínimo de giro entre 0 e 100.');
	}
	const subgrupos = [...new Set(String(q.subgrupo ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d+:\d+$/.test(s)))];
	return {
		texto: texto(q.texto).slice(0, 100),
		filial: inteiro(q.filial),
		setor: inteiro(q.setor),
		dias: Math.round((Date.parse(fim) - Date.parse(dataInicial)) / 86400000) + 1,
		data_inicial: dataInicial,
		data_final: fim,
		giro_minimo: giroMinimo,
		estoque: psm.SITUACOES_ESTOQUE[q.estoque] ? q.estoque : PADROES.estoque,
		cadastro: psm.SITUACOES_CADASTRO[q.cadastro] ? q.cadastro : PADROES.cadastro,
		marca: lista(q.marca),
		grupo: lista(q.grupo),
		subgrupo: subgrupos,
		agrupar: psm.AGRUPAMENTOS[q.agrupar] ? q.agrupar : PADROES.agrupar,
		codigos: lista(q.codigos),
	};
}

/* ---------------------------------------------------------------- setores, parâmetros e leitura */

/** Setores das empresas liberadas ao usuário (e vinculados a ele), da empresa e do setor escolhidos. */
async function setoresDoFiltro(req, filial = 0, setor = 0) {
	const base = await movimentacao.comum.lerFiltros({ filial, setor }, req.userId);
	if (!base.setores.length) return [];
	const linhas = await consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial,
			COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa
		FROM ${PRINCIPAL()}.setores s LEFT JOIN ${PRINCIPAL()}.empresas e ON e.FILIAL = s.FILIAL
		WHERE s.CODIGO IN (:setores) ORDER BY s.FILIAL, s.NOME`, { setores: base.setores });
	return linhas.map((s) => ({ codigo: numero(s.codigo), nome: s.nome || `Setor ${s.codigo}`, filial: numero(s.filial), empresa: s.empresa || '' }));
}

/** Casas decimais da quantidade (empresa do login: nas vendas; em branco, a geral da empresa). */
async function casasDecimais() {
	const e = await empresaDoLogin().catch(() => null);
	const filial = e ? numero(e.filial) : 0;
	const [p] = filial ? await consultar(`SELECT * FROM ${PRINCIPAL()}.empresas WHERE FILIAL = :filial`, { filial }).catch(() => []) : [];
	for (const v of [p && p.DECIMAL_PROD_QTDE_VENDAS, p && p.DECIMAL_PROD_QTDE]) {
		if (v === null || v === undefined || String(v).trim() === '') continue;
		const n = parseInt(v, 10);
		if (Number.isFinite(n)) return { quantidade: Math.min(Math.max(n, 0), 7) };
	}
	return { quantidade: 3 };
}

const NOME_FORN = (a) => `IF(${a}.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(${a}.NOME_FANTASIA), TRIM(${a}.RAZAO_SOCIAL))`;

/**
 * Movimentos de estoque por produto nos setores (unidade base; mvto_produtos.QUANTIDADE já está nela):
 *  - anterior: todos os movimentos não cancelados antes da data inicial (o estoque no início do período);
 *  - outras_saidas: saídas do período que não são venda faturada nem transferência entre setores (requisições,
 *    consumo de produção, acertos, devoluções de compra...), só informativa.
 * A nota só é lida para as saídas de faturamento do período (para separar a venda das demais).
 */
async function movimentosPorProduto(setores, f) {
	const venda = `m.TIPO = 'F' AND T.TIPO = 'V'`;
	const linhas = await consultar(`SELECT m.PRODUTO produto,
			SUM(IF(m.DATA_MVTO < :inicio, IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE, 0)) anterior,
			SUM(IF(m.DATA_MVTO BETWEEN :inicio AND :fim AND m.ENT_SAI = 'S' AND m.TIPO <> 'T' AND NOT (${venda}), m.QUANTIDADE, 0)) outras_saidas
		FROM ${PRINCIPAL()}.mvto_produtos m
		LEFT JOIN ${PRINCIPAL()}.cad_nf CN ON m.TIPO = 'F' AND m.ENT_SAI = 'S' AND m.DATA_MVTO >= :inicio AND CN.CODIGO = m.CHAVE_MVTO
		LEFT JOIN ${PRINCIPAL()}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
		WHERE m.SETOR IN (:setores) AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S') AND m.DATA_MVTO <= :fim
		GROUP BY m.PRODUTO`, { setores, inicio: f.data_inicial, fim: f.data_final });
	return new Map(linhas.map((l) => [numero(l.produto), l]));
}

/**
 * Notas faturadas por produto nos setores (como no desktop: TIPO F, transação V = venda e C = compra, pela data de
 * saída/entrada da nota): vendas e compras do período e as datas da última venda e da última compra até a data final.
 */
async function notasPorProduto(setores, f) {
	const noPeriodo = 'CN.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim';
	const linhas = await consultar(`SELECT m.PRODUTO produto,
			SUM(IF(m.ENT_SAI = 'S' AND T.TIPO = 'V' AND ${noPeriodo}, m.QUANTIDADE, 0)) vendas,
			SUM(IF(m.ENT_SAI = 'E' AND T.TIPO = 'C' AND ${noPeriodo}, m.QUANTIDADE, 0)) compras,
			DATE_FORMAT(MAX(IF(m.ENT_SAI = 'S' AND T.TIPO = 'V', CN.DATA_SAIDA_ENTRADA, NULL)), '%Y-%m-%d') ult_venda,
			DATE_FORMAT(MAX(IF(m.ENT_SAI = 'E' AND T.TIPO = 'C', CN.DATA_SAIDA_ENTRADA, NULL)), '%Y-%m-%d') ult_compra
		FROM ${PRINCIPAL()}.mvto_produtos m
		JOIN ${PRINCIPAL()}.cad_nf CN ON CN.CODIGO = m.CHAVE_MVTO
		JOIN ${PRINCIPAL()}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
		WHERE m.TIPO = 'F' AND m.SETOR IN (:setores) AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S') AND T.TIPO IN ('V', 'C')
			AND CN.DATA_SAIDA_ENTRADA BETWEEN '1900-01-01' AND :fim
		GROUP BY m.PRODUTO`, { setores, inicio: f.data_inicial, fim: f.data_final });
	return new Map(linhas.map((l) => [numero(l.produto), l]));
}

/** Estoque atual de cada produto (unidade base) somando os setores, só da referência 0 (como todo o SAX Web). */
async function estoquePorProduto(setores) {
	const linhas = await consultar(`SELECT ps.PRODUTO produto, SUM(${unidades.sql.saldoBase('ps', 'ups')}) qtd
		FROM ${PRINCIPAL()}.prod_setor ps LEFT JOIN ${PUBLICO()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
		WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores)
		GROUP BY ps.PRODUTO`, { setores });
	return new Map(linhas.map((l) => [numero(l.produto), numero(l.qtd)]));
}

/** Cadastro de todos os produtos (os filtros de cadastro, marca e grupo são aplicados em memória). */
function lerProdutos() {
	return consultar(`SELECT P.CODIGO codigo, TRIM(P.DESCRICAO) descricao, TRIM(P.NUM_ORIGINAL) id1, TRIM(P.OUTRO_COD) id2, TRIM(P.NUM_FABRICANTE) barras,
			IF(P.ATIVO = 'N', 'N', 'S') ativo, P.DATA_CADASTRO data_cadastro, P.GRUPO grupo, P.SUBGRUPO subgrupo, P.MARCA marca,
			P.ULT_FORNECEDOR ult_fornecedor, P.CUSTO_MEDIO custo_medio, P.ULT_CUSTO ult_custo,
			TRIM(G.NOME) grupo_nome, TRIM(S.DESCRICAO) subgrupo_nome, TRIM(M.DESCRICAO) marca_nome, ${NOME_FORN('F')} ult_fornecedor_nome,
			${unidades.sql.siglaBase('P.CODIGO')} unidade
		FROM ${PUBLICO()}.cad_prod P
		LEFT JOIN ${PUBLICO()}.cad_pgru G ON G.CODIGO = P.GRUPO
		LEFT JOIN ${PUBLICO()}.subgrupos S ON S.COD_GRUPO = P.GRUPO AND S.CODIGO = P.SUBGRUPO AND P.SUBGRUPO <> 0
		LEFT JOIN ${PUBLICO()}.cad_pmar M ON M.CODIGO = P.MARCA
		LEFT JOIN ${PUBLICO()}.cad_forn F ON F.CODIGO = P.ULT_FORNECEDOR AND P.ULT_FORNECEDOR <> 0
		WHERE P.CODIGO <> 0`);
}

/** Monta a linha do relatório (campos usados pela grid, pelo filtro avançado e pela exportação). */
function montarLinha(p, mov, notas, estoque, f) {
	const n = psm.numerosDoProduto({
		anterior: mov && mov.anterior,
		outras_saidas: mov && mov.outras_saidas,
		vendas: notas && notas.vendas,
		compras: notas && notas.compras,
		ult_venda: dataIso(notas && notas.ult_venda),
		ult_compra: dataIso(notas && notas.ult_compra),
	}, estoque, numero(p.custo_medio), f.data_final);
	return {
		produto: numero(p.codigo),
		descricao: p.descricao || `Produto ${p.codigo}`,
		identificacao_1: p.id1 || '',
		identificacao_2: p.id2 || '',
		codigo_barras: p.barras || '',
		ativo: p.ativo,
		data_cadastro: dataIso(p.data_cadastro),
		unidade: p.unidade || '',
		grupo: numero(p.grupo),
		grupo_nome: p.grupo_nome || '',
		subgrupo: numero(p.subgrupo),
		subgrupo_nome: p.subgrupo_nome || '',
		marca: numero(p.marca),
		marca_nome: p.marca_nome || '',
		ult_fornecedor: numero(p.ult_fornecedor),
		ult_fornecedor_nome: p.ult_fornecedor_nome || '',
		custo_medio: numero(p.custo_medio),
		ult_custo: numero(p.ult_custo),
		...n,
	};
}

/* ---------------------------------------------------------------- cache e lista */

let cacheMapa = null;
const cache = () => {
	if (!cacheMapa) cacheMapa = bancoEmpresa.porEmpresa(() => new Map());
	return cacheMapa();
};
const SEGUNDOS_CACHE = 60;

/** Todos os produtos já com os números do período (cache de 60 s por usuário, empresa, setor e período). */
async function universo(req, f) {
	const chave = JSON.stringify([req.userId, f.filial, f.setor, f.data_inicial, f.data_final]);
	const mapa = cache();
	const guardado = mapa.get(chave);
	if (guardado && Date.now() - guardado.em < SEGUNDOS_CACHE * 1000) return guardado.valor;
	for (const [k, v] of mapa) if (Date.now() - v.em > SEGUNDOS_CACHE * 1000) mapa.delete(k);

	const inicio = Date.now();
	const setores = await setoresDoFiltro(req, f.filial, f.setor);
	const codigos = setores.map((s) => s.codigo);
	const vazio = Promise.resolve(new Map());
	const [produtos, movimentos, notas, estoque] = await Promise.all([
		lerProdutos(),
		codigos.length ? movimentosPorProduto(codigos, f) : vazio,
		codigos.length ? notasPorProduto(codigos, f) : vazio,
		codigos.length ? estoquePorProduto(codigos) : vazio,
	]);
	const linhas = produtos.map((p) => {
		const c = numero(p.codigo);
		return montarLinha(p, movimentos.get(c), notas.get(c), estoque.get(c) || 0, f);
	});
	const valor = { linhas, setores, ms: Date.now() - inicio };
	mapa.set(chave, { em: Date.now(), valor });
	return valor;
}

/** Filtros da tela sobre os produtos (giro mínimo, estoque, cadastro, marca, grupo, subgrupo, texto e marcados). */
function filtrar(linhas, f) {
	const termos = semAcento(f.texto).split(/\s+/).filter(Boolean);
	const codigos = f.codigos && f.codigos.length ? new Set(f.codigos) : null;
	return linhas.filter((l) => {
		if (codigos && !codigos.has(l.produto)) return false;
		if (f.cadastro === 'ativos' && l.ativo !== 'S') return false;
		if (f.cadastro === 'inativos' && l.ativo === 'S') return false;
		if (f.marca.length && !f.marca.includes(l.marca)) return false;
		if (f.grupo.length && !f.grupo.includes(l.grupo)) return false;
		if (f.subgrupo.length && !f.subgrupo.includes(`${l.grupo}:${l.subgrupo}`)) return false;
		if (!psm.entra(l, f)) return false;
		if (termos.length) {
			const alvo = semAcento([l.produto, l.descricao, l.identificacao_1, l.identificacao_2, l.codigo_barras].join(' '));
			if (!termos.every((t) => alvo.includes(t))) return false;
		}
		return true;
	});
}

function ordenar(linhas, q) {
	let campo = 'descricao';
	let dir = 1;
	try {
		const [o] = JSON.parse(q.ordem || '[]');
		if (o && filtrosSemMov.ORDENS().has(o.campo)) { campo = o.campo; dir = String(o.ordem).toLowerCase() === 'desc' ? -1 : 1; }
	} catch (e) { /* ordem inválida: a padrão */ }
	const valor = (l) => {
		const v = l[campo];
		if (v === null || v === undefined || v === '') return null;
		return typeof v === 'string' ? v.toLocaleLowerCase('pt-BR') : v;
	};
	const comparar = (x, y) => {
		if (x === null && y === null) return 0;
		if (x === null) return 1; // vazios sempre no fim
		if (y === null) return -1;
		if (typeof x === 'string' && typeof y === 'string') return x.localeCompare(y, 'pt-BR') * dir;
		return (x < y ? -1 : x > y ? 1 : 0) * dir;
	};
	return [...linhas].sort((a, b) => {
		// Nas visões agrupadas, os grupos vêm em ordem alfabética ("Sem ..." no fim) e a ordem escolhida vale dentro deles
		if (a.agrupamento !== b.agrupamento) {
			const g = String(a.agrupamento_ordem).localeCompare(String(b.agrupamento_ordem), 'pt-BR');
			if (g) return g;
			return String(a.agrupamento).localeCompare(String(b.agrupamento));
		}
		return comparar(valor(a), valor(b)) || a.produto - b.produto;
	});
}

/** Lista final: filtros da tela, filtro avançado, agrupamento e ordem. Lança ErroFiltro (422). */
async function listaFinal(req, q) {
	const f = lerFiltros(q);
	const [{ linhas: todas, setores, ms }, verCustos] = await Promise.all([universo(req, f), pode(req, 'custos')]);
	let linhas = filtrar(todas, f);
	if (q.avancado) {
		const filtro = avaliador(q.avancado, filtrosSemMov.campos(), { permitido: await filtrosSemMov.permitido(req) });
		linhas = linhas.filter(filtro);
	}
	linhas = linhas.map((l) => ({ ...l, ...psm.grupoDa(l, f.agrupar) }));
	if (!verCustos) linhas = linhas.map((l) => ({ ...l, custo_medio: null, ult_custo: null, valor_parado: null }));
	return { f, linhas: ordenar(linhas, q), setores, verCustos, ms };
}

/* ---------------------------------------------------------------- rotas */

/** GET /produtos_sem_movimento */
async function index(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const { f, linhas, setores, verCustos, ms } = await listaFinal(req, req.query);
		if (String(req.query.somente_total) === '1') return res.json({ total: linhas.length });
		const limit = req.query.limit === undefined ? 25 : parseInt(req.query.limit, 10);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const pagina = limit > 0 ? linhas.slice(offset, offset + Math.min(limit, 500)) : linhas;
		// Subtotais só dos grupos da página (na exportação, de todos)
		const gruposPagina = new Set(pagina.map((l) => l.agrupamento).filter(Boolean));
		const grupos = psm.totaisPorGrupo(linhas.filter((l) => gruposPagina.has(l.agrupamento)));
		const totais = psm.totais(linhas);
		if (!verCustos) {
			totais.valor_parado = null;
			for (const g of Object.values(grupos)) g.valor_parado = null;
		}
		res.json({
			total: linhas.length,
			totais,
			grupos,
			contexto: {
				agrupar: f.agrupar, agrupar_nome: psm.AGRUPAMENTOS[f.agrupar], ver_custos: verCustos, ms,
				data_inicial: f.data_inicial, data_final: f.data_final, dias: f.dias, giro_minimo: f.giro_minimo,
				setores: setores.map(({ codigo, nome, empresa }) => ({ codigo, nome, empresa })),
			},
			data: pagina,
		});
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao montar o relatório de produtos sem movimentação:', erro);
		res.status(500).json({ message: 'Não foi possível montar o relatório de produtos sem movimentação agora. Tente novamente.' });
	}
}

/** GET /produtos_sem_movimento/opcoes: empresas e setores liberados, padrões, casas, rótulos e permissões da tela. */
async function opcoes(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [setores, casas, rotulos, verCustos, empresas] = await Promise.all([
			setoresDoFiltro(req, 0, 0), casasDecimais(), filtrosSemMov.rotulos(), pode(req, 'custos'),
			consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ, RAZAO_SOCIAL) nome FROM ${PRINCIPAL()}.empresas
				WHERE COALESCE(ATIVO, 'S') <> 'N'${condFilial} ORDER BY FILIAL`).catch(() => []),
		]);
		res.json({
			setores,
			empresas: empresas.map((e) => ({ codigo: numero(e.codigo), nome: e.nome })),
			padroes: { ...PADROES, data_final: hoje() },
			agrupamentos: psm.AGRUPAMENTOS, situacoes_estoque: psm.SITUACOES_ESTOQUE, situacoes_cadastro: psm.SITUACOES_CADASTRO,
			casas, rotulos, permissoes: { custos: verCustos },
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções dos produtos sem movimentação:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

module.exports = { index, opcoes, catalogo: filtrosSemMov.catalogo, lerFiltros, filtrar, ordenar, PADROES };
