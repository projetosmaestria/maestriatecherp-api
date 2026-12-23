const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { empresaDoLogin } = require('../../utils/parametros_cliente');
const { ErroFiltro } = require('../../utils/filtro_avancado');
const { avaliador } = require('../../utils/filtro_avancado_memoria');
const colunasGrid = require('../../utils/colunas_grid');
const unidades = require('../../services/estoque/unidades');
const nc = require('../../services/compras/necessidade_compra');
const movimentacao = require('./movimentacao_estoque');
const filtrosNecessidade = require('./necessidade_compra_filtros');

/*
 * Compras > Necessidade de compra (SAX Web; desktop VENDAS/NecCompra.pas, permissão 060). Uma conta só, explicada
 * (services/compras/necessidade_compra.js): estoque alvo − disponível projetado = falta, arredondada na unidade de
 * compra. Proposta e decisões em docs/necessidade_compra/01_levantamento.md.
 *
 *   GET /necessidade_compra                 lista calculada (060.01): texto, setores (1,2), fornecedor, modo_fornecedor
 *                                           (ultimo | produto), grupo, marca, tipo, situacao (falta | abaixo_minimo |
 *                                           todos), meses, dias, seguranca, acertos (S), unidade (compra | base),
 *                                           avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1
 *   GET /necessidade_compra/opcoes          setores que entram na conta, padrões, fórmula e permissões da tela
 *   GET /necessidade_compra/filtros         catálogo do filtro avançado (necessidade_compra_filtros.js)
 *   GET /necessidade_compra/:produto        prévia "por que comprar": a conta passo a passo e as listas de origem
 *   Ações em lote (necessidade_compra_acoes.js): conferir, solicitacoes, cotacao, orcamentos, transferencia
 *
 * Sem tabela própria: a conta é feita em memória com consultas agregadas (os componentes do estoque real pela mesma
 * rotina da Movimentação de estoque, estoqueReal.calcularPosicao) e fica 60 s em cache por usuário e filtros, para a
 * paginação, a contagem do filtro avançado e a exportação não recalcularem.
 *
 * Visibilidade: só os setores das empresas liberadas ao usuário (e os vinculados a ele, como na Movimentação de
 * estoque) e marcados "Considerar na necessidade de compra"; documentos da prévia e contagens só das empresas liberadas.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');
const PRODUCAO = () => bancoEmpresa.banco('producao');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 4) => Math.round((numero(v) + Number.EPSILON) * 10 ** casas) / 10 ** casas;
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const lista = (v) => [...new Set(String(v ?? '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0))];
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Compra > 060 - Necessidade de compra
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const PERMISSAO = {
	consultar: { codigo: '060.01', nome: 'Acessar', item: 'Compra &gt; 060 - Necessidade de compra' },
	transferir: { codigo: '060.02', nome: 'Acessar Transferência De Estoque', item: 'Compra &gt; 060 - Necessidade de compra' },
	custos: { codigo: '009.11', nome: 'Visualizar custos', item: 'Cadastros &gt; Produtos &gt; 009 - Cadastro' },
	solicitacao: { codigo: '343.02', nome: 'Nova', item: 'Compra &gt; 343 - Solicitações de compra' },
	cotacao: { codigo: '029.02', nome: 'Novo', item: 'Compra &gt; 029 - Cotação' },
	orcamento: { codigo: '027.02', nome: 'Novo', item: 'Compra &gt; 027 - Orçamentos' },
	transferencia: { codigo: '053.02', nome: 'Novo', item: 'Estoque &gt; Movimentação interna &gt; 053 - Requisições e Transferências' },
};
const mensagemPermissao = (acao, p) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const pode = (req, chave) => helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId);
async function exigir(req, res, chave, acao) {
	if (await pode(req, chave)) return true;
	res.status(403).json({ message: mensagemPermissao(acao, PERMISSAO[chave]), permissao: PERMISSAO[chave].codigo });
	return false;
}

const SITUACOES = { falta: 'Com falta', abaixo_minimo: 'Abaixo do mínimo', todos: 'Todos' };

/** Filtros da tela (fora o avançado e a paginação). */
function lerFiltros(q = {}) {
	return {
		texto: String(q.texto || '').trim().slice(0, 100),
		setores: lista(q.setores),
		fornecedor: inteiro(q.fornecedor),
		modo_fornecedor: q.modo_fornecedor === 'produto' ? 'produto' : 'ultimo',
		grupo: lista(q.grupo),
		marca: lista(q.marca),
		tipo: /^\d{1,2}$/.test(String(q.tipo ?? '')) ? Number(q.tipo) : null,
		situacao: SITUACOES[q.situacao] ? q.situacao : 'falta',
		unidade: q.unidade === 'base' ? 'base' : 'compra',
		...nc.opcoes(q),
	};
}

/* ---------------------------------------------------------------- setores, parâmetros e dados de apoio */

/**
 * Setores da conta: os das empresas liberadas (e vinculados ao usuário), ativos e marcados "Considerar na necessidade
 * de compra". Sem escolha na tela, os do "estoque atual" (EST_ATUAL = 'X'); sem nenhum marcado assim, todos.
 */
async function setoresDaConta(req, pedidos = []) {
	const base = await movimentacao.comum.lerFiltros({}, req.userId);
	if (!base.setores.length) return { disponiveis: [], escolhidos: [] };
	const linhas = await consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial, s.EST_ATUAL est_atual,
			COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa
		FROM ${PRINCIPAL()}.setores s LEFT JOIN ${PRINCIPAL()}.empresas e ON e.FILIAL = s.FILIAL
		WHERE s.CODIGO IN (:setores) AND COALESCE(s.ATIVO, 'S') <> 'N' AND COALESCE(s.CONSIDERAR_NECESSIDADE_COMPRA, 'S') = 'S'
		ORDER BY s.FILIAL, s.NOME`, { setores: base.setores });
	const disponiveis = linhas.map((s) => ({ codigo: numero(s.codigo), nome: s.nome || `Setor ${s.codigo}`, filial: numero(s.filial), empresa: s.empresa || '', estoque_atual: s.est_atual === 'X' }));
	let escolhidos = pedidos.length ? disponiveis.filter((s) => pedidos.includes(s.codigo)) : disponiveis.filter((s) => s.estoque_atual);
	if (!pedidos.length && !escolhidos.length) escolhidos = disponiveis;
	return { disponiveis, escolhidos };
}

/** Parâmetros da empresa do login: CONSID_COMPRAS (conta o a receber) e casas da quantidade nas compras. */
async function parametrosEmpresa() {
	const e = await empresaDoLogin().catch(() => null);
	const filial = e ? numero(e.filial) : 0;
	const [p] = filial ? await consultar(`SELECT CONSID_COMPRAS consid, DECIMAL_PROD_QTDE_COMPRAS casas FROM ${PRINCIPAL()}.empresas WHERE FILIAL = :filial`, { filial }).catch(() => []) : [];
	const casas = p && p.casas !== null && p.casas !== undefined && String(p.casas) !== '' ? Math.min(Math.max(parseInt(p.casas, 10), 0), 7) : 4;
	return { filial, considerarCompras: String((p && p.consid) || '').toUpperCase() === 'S', casas: Number.isFinite(casas) ? casas : 4 };
}

/** Produtos da conta: ativos, sem grade, com os filtros do cadastro (texto, grupo, marca, tipo, fornecedor). */
async function universo(f, produtos = null) {
	const where = ["COALESCE(p.ATIVO, 'S') <> 'N'", 'COALESCE(p.GRADE, 0) = 0'];
	const r = {};
	if (produtos) { where.push('p.CODIGO IN (:produtos)'); r.produtos = produtos.length ? produtos : [0]; }
	if (f.grupo.length) { where.push('p.GRUPO IN (:grupo)'); r.grupo = f.grupo; }
	if (f.marca.length) { where.push('p.MARCA IN (:marca)'); r.marca = f.marca; }
	if (f.tipo !== null) { where.push('p.TIPO = :tipo'); r.tipo = f.tipo; }
	if (f.texto) {
		const exato = /^(\d+)\s*[^a-zA-Z0-9\s]$/.exec(f.texto);
		if (exato) { where.push('p.CODIGO = :exato'); r.exato = parseInt(exato[1], 10); } else {
			where.push('(p.DESCRICAO LIKE :like OR p.NUM_ORIGINAL LIKE :like OR p.OUTRO_COD LIKE :like OR p.NUM_FABRICANTE LIKE :like OR p.CODIGO = :num)');
			r.like = `%${f.texto.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
			r.num = /^\d+$/.test(f.texto) ? parseInt(f.texto, 10) : -1;
		}
	}
	if (f.fornecedor) {
		const doProduto = `EXISTS (SELECT 1 FROM ${PRINCIPAL()}.for_prod fp WHERE fp.PRODUTO = p.CODIGO AND fp.FORNECEDOR = :fornecedor)`;
		where.push(f.modo_fornecedor === 'produto' ? doProduto : `(p.ULT_FORNECEDOR = :fornecedor OR (COALESCE(p.ULT_FORNECEDOR, 0) = 0 AND ${doProduto}))`);
		r.fornecedor = f.fornecedor;
	}
	return consultar(`SELECT p.CODIGO produto, TRIM(p.DESCRICAO) descricao, TRIM(p.NUM_ORIGINAL) referencia, TRIM(p.OUTRO_COD) outro_cod,
			TRIM(p.NUM_FABRICANTE) codigo_barras, p.GRUPO grupo, p.SUBGRUPO subgrupo, p.MARCA marca, p.TIPO tipo, p.CONTR_LOTE_SERIE controla_lote,
			p.ESTOQUE_MIN minimo, p.ESTOQUE_MAX maximo, p.LOTE_ECONOMICO lote_economico, p.ULT_FORNECEDOR ult_fornecedor, p.ULT_CUSTO ult_custo,
			IF(p.ULT_COMPRA > '1900-01-01', DATE_FORMAT(p.ULT_COMPRA, '%Y-%m-%d'), NULL) ult_compra, TRIM(g.NOME) grupo_nome, TRIM(m.DESCRICAO) marca_nome
		FROM ${PUBLICO()}.cad_prod p
		LEFT JOIN ${PUBLICO()}.cad_pgru g ON g.CODIGO = p.GRUPO
		LEFT JOIN ${PUBLICO()}.cad_pmar m ON m.CODIGO = p.MARCA
		WHERE ${where.join(' AND ')}`, r);
}

// Tipos de movimento que entram no consumo (mvto_produtos.QUANTIDADE na unidade base). Faturamento: saída por
// transação que não é de compra nem devolução soma; entrada por transação de devolução subtrai. Produção e requisição:
// saída soma e entrada (estorno) subtrai; o produto acabado (P) só na saída. Acertos (A) de saída só com a opção.
const PRODUCAO_CONSUMO = ['PU', 'PP', 'PED', 'PSD', 'PST'];
const SQL_CONSUMO = () => `CASE
		WHEN m.TIPO = 'F' AND m.ENT_SAI = 'S' AND COALESCE(t.TIPO, '') NOT IN ('C', 'D') THEN m.QUANTIDADE
		WHEN m.TIPO = 'F' AND m.ENT_SAI = 'E' AND t.TIPO = 'D' THEN -m.QUANTIDADE
		WHEN m.TIPO IN ('Q', ${PRODUCAO_CONSUMO.map((x) => `'${x}'`).join(', ')}) THEN IF(m.ENT_SAI = 'S', m.QUANTIDADE, -m.QUANTIDADE)
		WHEN m.TIPO = 'P' AND m.ENT_SAI = 'S' THEN m.QUANTIDADE
		WHEN :acertos = 1 AND m.TIPO = 'A' AND m.ENT_SAI = 'S' THEN m.QUANTIDADE
		ELSE 0 END`;
// Sem produto (a lista toda), o índice de DATA_MVTO: o MySQL 5.6 escolhia o de CANCELADA e lia a tabela quase inteira
// (0,69 s × 0,08 s na engepad com 3 meses, EXPLAIN de 12/11/2026). Com um produto (prévia), fica o índice de PRODUTO.
const FROM_CONSUMO = (produto = 0) => `FROM ${PRINCIPAL()}.mvto_produtos m${produto ? '' : ' FORCE INDEX (DATA_MVTO)'}
		LEFT JOIN ${PRINCIPAL()}.cad_nf n ON m.TIPO = 'F' AND n.CODIGO = m.CHAVE_MVTO
		LEFT JOIN ${PRINCIPAL()}.transacoes t ON t.FILIAL = n.FILIAL AND t.CODIGO = n.TRANSACAO
		WHERE m.DATA_MVTO BETWEEN :inicio AND :fim AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')
			AND m.SETOR IN (:setores) AND m.TIPO IN ('F', 'Q', 'P', 'A', ${PRODUCAO_CONSUMO.map((x) => `'${x}'`).join(', ')})`;

/** Consumo líquido por produto e mês: Map(produto => { 'AAAA-MM': quantidade }). Uma consulta só. */
async function consumoPorProduto({ setores, inicio, fim, acertos, produto = 0 }) {
	const mapa = new Map();
	if (!setores.length) return mapa;
	const linhas = await consultar(`SELECT m.PRODUTO produto, DATE_FORMAT(m.DATA_MVTO, '%Y-%m') mes, SUM(${SQL_CONSUMO()}) qtd
		${FROM_CONSUMO(produto)}${produto ? ' AND m.PRODUTO = :produto' : ''}
		GROUP BY m.PRODUTO, mes`, { setores, inicio, fim, acertos: acertos ? 1 : 0, produto });
	for (const l of linhas) {
		if (!mapa.has(l.produto)) mapa.set(l.produto, {});
		mapa.get(l.produto)[l.mes] = numero(l.qtd);
	}
	return mapa;
}

/*
 * Prazo de entrega pelo histórico: dias entre a data do pedido de compra (cad_comp.DATA_PEDIDO) e a entrada da nota que
 * o recebeu (cad_nf.PEDIDO, nota de fornecedor não cancelada), nos últimos 12 meses, das empresas liberadas. Fica 10 min
 * em cache por empresa e lista de empresas liberadas.
 */
const cachePrazos = bancoEmpresa.porEmpresa(() => new Map());
async function prazosHistorico(req) {
	const condicao = await filiais.condicao(req, 'n.FILIAL');
	const chave = condicao || 'todas';
	const guardado = cachePrazos().get(chave);
	if (guardado && Date.now() - guardado.em < 10 * 60000) return guardado.mapa;
	const linhas = await consultar(`SELECT c.FORNECEDOR fornecedor, DATEDIFF(n.DATA_SAIDA_ENTRADA, c.DATA_PEDIDO) dias
		FROM ${PRINCIPAL()}.cad_nf n JOIN ${PRINCIPAL()}.cad_comp c ON c.CODIGO = n.PEDIDO
		WHERE n.CLI_FOR = 'F' AND n.PEDIDO > 0 AND COALESCE(n.CANCELADA, 'N') <> 'S'
			AND n.DATA_SAIDA_ENTRADA >= CURDATE() - INTERVAL 12 MONTH AND c.DATA_PEDIDO > '1900-01-01'${condicao}`).catch(() => []);
	const mapa = new Map();
	for (const l of linhas) {
		if (l.dias === null || numero(l.dias) < 0 || numero(l.dias) > 365) continue;
		if (!mapa.has(l.fornecedor)) mapa.set(l.fornecedor, []);
		mapa.get(l.fornecedor).push(numero(l.dias));
	}
	cachePrazos().set(chave, { em: Date.now(), mapa });
	return mapa;
}

/** Fornecedores de cada produto (for_prod), o mais recente primeiro: Map(produto => [{ fornecedor, ult_custo, ult_compra }]). */
async function fornecedoresDosProdutos(produtos) {
	const mapa = new Map();
	if (!produtos.length) return mapa;
	const linhas = await consultar(`SELECT fp.PRODUTO produto, fp.FORNECEDOR fornecedor, MAX(fp.ULT_CUSTO) ult_custo,
			MAX(IF(fp.ULT_COMPRA > '1900-01-01', fp.ULT_COMPRA, NULL)) ult_compra
		FROM ${PRINCIPAL()}.for_prod fp WHERE fp.PRODUTO IN (:produtos) AND fp.FORNECEDOR > 0
		GROUP BY fp.PRODUTO, fp.FORNECEDOR ORDER BY fp.PRODUTO, ult_compra DESC`, { produtos });
	for (const l of linhas) {
		if (!mapa.has(l.produto)) mapa.set(l.produto, []);
		mapa.get(l.produto).push({ fornecedor: numero(l.fornecedor), ult_custo: numero(l.ult_custo), ult_compra: l.ult_compra ? String(l.ult_compra).slice(0, 10) : null });
	}
	return mapa;
}

/** Nome e prazo do cadastro dos fornecedores. */
async function cadastroFornecedores(codigos) {
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await consultar(`SELECT f.CODIGO codigo, IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) nome,
			COALESCE(f.PRAZO_PREVISAO_ENTREGA_DIAS, 0) prazo, f.ATIVO ativo
		FROM ${PUBLICO()}.cad_forn f WHERE f.CODIGO IN (:codigos)`, { codigos });
	for (const l of linhas) mapa.set(numero(l.codigo), { nome: l.nome || `Fornecedor ${l.codigo}`, prazo: numero(l.prazo), ativo: l.ativo });
	return mapa;
}

/** Mínimo de cada produto no setor (prod_setor.ESTOQUE_MINIMO > 0), usado quando a conta é de um setor só. */
async function minimosDoSetor(setor) {
	const linhas = await consultar(`SELECT PRODUTO produto, MAX(ESTOQUE_MINIMO) minimo FROM ${PRINCIPAL()}.prod_setor
		WHERE SETOR = :setor AND LIG_COD_REFERENCIA = 0 AND ESTOQUE_MINIMO > 0 GROUP BY PRODUTO`, { setor });
	return new Map(linhas.map((l) => [l.produto, numero(l.minimo)]));
}

/** Estoque de cada produto por setor (unidade base), só quando a coluna é pedida. */
async function estoquePorSetor(setores, produto = 0) {
	const mapa = new Map();
	if (!setores.length) return mapa;
	const linhas = await consultar(`SELECT ps.PRODUTO produto, ps.SETOR setor, SUM(${unidades.sql.saldoBase('ps', 'ups')}) qtd
		FROM ${PRINCIPAL()}.prod_setor ps LEFT JOIN ${PUBLICO()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
		WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores)${produto ? ' AND ps.PRODUTO = :produto' : ''}
		GROUP BY ps.PRODUTO, ps.SETOR HAVING qtd <> 0`, { setores, produto });
	for (const l of linhas) {
		if (!mapa.has(l.produto)) mapa.set(l.produto, []);
		mapa.get(l.produto).push({ setor: numero(l.setor), quantidade: numero(l.qtd) });
	}
	return mapa;
}

/**
 * Documentos em andamento por produto (empresas liberadas): solicitações aguardando, cotações em aberto e pedidos de
 * compra a receber. Map(produto => { solicitacoes, cotacoes, pedidos }).
 */
async function emAndamento(req, produto = 0) {
	const [cs, cc, cp] = await Promise.all([filiais.condicao(req, 's.FILIAL'), filiais.condicao(req, 'c.FILIAL'), filiais.condicao(req, 'CC.FILIAL')]);
	const p = produto ? ' AND {c} = :produto' : '';
	const [sol, cot, ped] = await Promise.all([
		consultar(`SELECT s.PRODUTO produto, COUNT(*) n FROM ${PRINCIPAL()}.solic_compra s WHERE s.SITUACAO = 'W'${cs}${p.replace('{c}', 's.PRODUTO')} GROUP BY s.PRODUTO`, { produto }),
		consultar(`SELECT pc.PRODUTO produto, COUNT(DISTINCT pc.COTACAO) n FROM ${PRINCIPAL()}.pro_cota pc JOIN ${PRINCIPAL()}.cad_cota c ON c.CODIGO = pc.COTACAO
			WHERE c.SITUACAO = 'EA'${cc}${p.replace('{c}', 'pc.PRODUTO')} GROUP BY pc.PRODUTO`, { produto }),
		consultar(`SELECT PC.PRODUTO produto, COUNT(DISTINCT CC.CODIGO) n FROM ${PRINCIPAL()}.cad_comp CC JOIN ${PRINCIPAL()}.pro_comp PC ON PC.ORDEM = CC.CODIGO
			WHERE CC.SITUACAO IN ('AI', 'AP', 'FP') AND PC.APROVADO = 'A' AND PC.QUANTIDADE > PC.QTDE_MOV${cp}${p.replace('{c}', 'PC.PRODUTO')} GROUP BY PC.PRODUTO`, { produto }),
	]);
	const mapa = new Map();
	const linha = (k) => { if (!mapa.has(k)) mapa.set(k, { solicitacoes: 0, cotacoes: 0, pedidos: 0 }); return mapa.get(k); };
	sol.forEach((l) => { linha(l.produto).solicitacoes = numero(l.n); });
	cot.forEach((l) => { linha(l.produto).cotacoes = numero(l.n); });
	ped.forEach((l) => { linha(l.produto).pedidos = numero(l.n); });
	return mapa;
}

/** Unidade de compra (padrão de entrada) e unidade base de cada produto. */
async function unidadesDosProdutos(produtos) {
	const mapa = new Map();
	for (let i = 0; i < produtos.length; i += 5000) {
		const parte = await unidades.doProdutos(db_principal, produtos.slice(i, i + 5000), { uso: 'entrada' });
		for (const [p, uns] of parte) {
			const compra = uns[0];
			const base = unidades.ordenar(uns, 'base')[0];
			mapa.set(p, {
				compra: { sigla: compra.sigla, fator: compra.fator_qtde || 1, fracionavel: compra.fracionavel !== 'N', item: compra.item },
				base: { sigla: base.sigla, fracionavel: base.fracionavel !== 'N' },
			});
		}
	}
	return mapa;
}

/* ---------------------------------------------------------------- a conta */

/**
 * Calcula a necessidade dos produtos do universo nos setores escolhidos. Devolve { linhas (unidade base, com tudo que a
 * tela e a prévia usam), contexto }. `produto` restringe a um produto (prévia).
 */
async function calcularBase(req, f, { produto = 0, produtos = null, setoresFixos = null, estoqueSetores = false } = {}) {
	const setores = setoresFixos ? { disponiveis: setoresFixos, escolhidos: setoresFixos } : await setoresDaConta(req, f.setores);
	const codSetores = setores.escolhidos.map((s) => s.codigo);
	const periodo = nc.mesesCompletos(hoje(), f.meses);
	const [formula, param, verCustos, prazos] = await Promise.all([
		movimentacao.estoqueReal.lerFormula(), parametrosEmpresa(), pode(req, 'custos'), prazosHistorico(req),
	]);
	const contexto = {
		setores: setores.escolhidos, setores_disponiveis: setores.disponiveis, periodo, opcoes: { meses: f.meses, dias: f.dias, seguranca: f.seguranca, acertos: f.acertos },
		formula: formula.componentes.filter((c) => c.ativo).map(({ chave, nome, sinal }) => ({ chave, nome, sinal })), formula_texto: formula.texto,
		considerar_compras: param.considerarCompras, casas: param.casas, ver_custos: verCustos, unidade: f.unidade,
	};
	if (!codSetores.length) return { linhas: [], contexto };

	const produtosUniverso = await universo(f, produto ? [produto] : produtos);
	const codigos = produtosUniverso.map((p) => numero(p.produto));
	if (!codigos.length) return { linhas: [], contexto };
	const [posicao, consumo, fornecedores, uns, andamento, minimosSetor, porSetor] = await Promise.all([
		movimentacao.estoqueReal.calcularPosicao({ setores: codSetores, produto: produto || null }, formula),
		consumoPorProduto({ setores: codSetores, inicio: periodo.inicio, fim: periodo.fim, acertos: f.acertos, produto }),
		fornecedoresDosProdutos(codigos),
		unidadesDosProdutos(codigos),
		emAndamento(req, produto),
		codSetores.length === 1 ? minimosDoSetor(codSetores[0]) : Promise.resolve(new Map()),
		estoqueSetores ? estoquePorSetor(codSetores, produto) : Promise.resolve(null),
	]);

	// Fornecedor da linha: o filtrado (modo "fornecedor do produto"), o último fornecedor do cadastro ou o mais recente do produto
	const daLinha = (p) => {
		const doProduto = fornecedores.get(numero(p.produto)) || [];
		if (f.fornecedor && f.modo_fornecedor === 'produto') return f.fornecedor;
		if (numero(p.ult_fornecedor) > 0) return numero(p.ult_fornecedor);
		return doProduto.length ? doProduto[0].fornecedor : 0;
	};
	const usados = [...new Set(produtosUniverso.map(daLinha).filter(Boolean))];
	const cadForn = await cadastroFornecedores(usados);
	const nomesSetor = new Map(setores.escolhidos.map((s) => [s.codigo, s.nome]));

	const linhas = produtosUniverso.map((p) => {
		const cod = numero(p.produto);
		const pos = posicao.get(cod) || { componentes: {} };
		const un = uns.get(cod) || { compra: { sigla: 'UND', fator: 1, fracionavel: true, item: 0 }, base: { sigla: 'UND', fracionavel: true } };
		const fornecedor = daLinha(p);
		const cf = cadForn.get(fornecedor) || null;
		const r = nc.calcular({
			consumo: consumo.get(cod) || {}, meses: periodo.meses, componentes: pos.componentes, formula, considerarCompras: param.considerarCompras,
			minimoProduto: p.minimo, minimoSetor: minimosSetor.get(cod) || 0, umSetor: codSetores.length === 1, maximo: p.maximo, loteEconomico: p.lote_economico,
			prazo: { historico: fornecedor ? prazos.get(fornecedor) || [] : [], cadastro: cf ? cf.prazo : 0 },
			opcoes: { dias: f.dias, seguranca: f.seguranca }, unidadeCompra: un.compra, unidadeBase: un.base.sigla, casas: param.casas,
		});
		const doProduto = fornecedores.get(cod) || [];
		const docs = andamento.get(cod) || { solicitacoes: 0, cotacoes: 0, pedidos: 0 };
		return {
			p, r, un, fornecedor, fornecedor_nome: cf ? cf.nome : '', fornecedores: doProduto.map((x) => x.fornecedor), docs,
			estoque_setores: porSetor ? (porSetor.get(cod) || []).map((x) => ({ ...x, nome: nomesSetor.get(x.setor) || `Setor ${x.setor}` })) : null,
			componentes: pos.componentes, ver_custos: verCustos,
		};
	});
	return { linhas, contexto };
}

/** Linha da grid na unidade exibida (compra ou base). "Comprar" fica sempre na unidade de compra. */
function montarLinha(x, unidade) {
	const { p, r, un } = x;
	const fator = unidade === 'base' ? 1 : (r.unidade_compra.fator || 1);
	const conv = (v) => (v === null || v === undefined ? null : arred(numero(v) / fator, 4));
	const reservado = r.disponivel.partes.filter((q) => q.sinal < 0).reduce((s, q) => s + q.valor, 0);
	const diario = r.consumo.diario;
	const linha = {
		produto: numero(p.produto), descricao: p.descricao || `Produto ${p.produto}`, referencia: p.referencia || '', outro_cod: p.outro_cod || '',
		codigo_barras: p.codigo_barras || '', grupo: numero(p.grupo), grupo_nome: p.grupo_nome || '', subgrupo: numero(p.subgrupo),
		marca: numero(p.marca), marca_nome: p.marca_nome || '', tipo: numero(p.tipo), controla_lote: p.controla_lote === 'S' ? 'S' : 'N',
		fracionavel: un.compra.fracionavel ? 'S' : 'N',
		unidade: unidade === 'base' ? r.unidade_base : r.unidade_compra.sigla, fator_exibido: fator,
		unidade_base: r.unidade_base, unidade_compra: r.unidade_compra.sigla, fator_compra: r.unidade_compra.fator, item_unidade_compra: un.compra.item || 0,
		estoque: conv(x.componentes.estoque_geral || 0), a_receber: conv(x.componentes.compra || 0), reservado: conv(reservado), disponivel: conv(r.disponivel.valor),
		consumo_mes: conv(r.consumo.media), consumo_diario: conv(diario),
		consumo_meses: r.consumo.meses.map((m) => ({ mes: m.mes, quantidade: conv(m.quantidade) })),
		cobertura_atual: diario > 0 ? Math.max(Math.floor(r.disponivel.valor / diario), 0) : null,
		cobertura: r.cobertura, prazo: r.prazo.dias, prazo_origem: r.prazo.origem, prazo_pedidos: r.prazo.pedidos,
		minimo: conv(r.minimo.valor), minimo_origem: r.minimo.origem, maximo: conv(r.maximo), lote_economico: conv(r.lote_economico),
		alvo: conv(r.alvo.valor), falta: conv(r.falta),
		comprar: r.sugestao.quantidade, comprar_base: r.sugestao.base,
		abaixo_minimo: r.minimo.valor > 0 && r.disponivel.valor < r.minimo.valor ? 'S' : 'N',
		fornecedor: x.fornecedor || 0, fornecedor_nome: x.fornecedor_nome, fornecedores: x.fornecedores,
		ult_compra: p.ult_compra || null,
		solicitacoes: x.docs.solicitacoes, cotacoes: x.docs.cotacoes, pedidos: x.docs.pedidos,
		aviso: x.docs.solicitacoes || x.docs.cotacoes || x.docs.pedidos ? 'S' : 'N',
		estoque_setores: x.estoque_setores ? x.estoque_setores.map((s) => `${s.nome}: ${arred(s.quantidade / fator, 4).toLocaleString('pt-BR')}`).join(' · ') : undefined,
	};
	if (x.ver_custos) {
		// ULT_CUSTO é por unidade base: na unidade de compra, × fator
		linha.ult_custo = arred(p.ult_custo, 6);
		linha.custo_compra = arred(numero(p.ult_custo) * r.unidade_compra.fator, 4);
		linha.valor_estimado = arred(numero(p.ult_custo) * r.sugestao.base, 2);
	}
	return linha;
}

const cache = bancoEmpresa.porEmpresa(() => new Map());
const SEGUNDOS_CACHE = 60;

/** Lista calculada e já filtrada pela situação (com cache de 60 s por usuário e filtros). */
async function listaCalculada(req, f, { estoqueSetores = false } = {}) {
	const chave = JSON.stringify([req.userId, f, estoqueSetores]);
	const mapa = cache();
	const guardado = mapa.get(chave);
	if (guardado && Date.now() - guardado.em < SEGUNDOS_CACHE * 1000) return guardado.valor;
	for (const [k, v] of mapa) if (Date.now() - v.em > SEGUNDOS_CACHE * 1000) mapa.delete(k);
	const inicio = Date.now();
	const { linhas, contexto } = await calcularBase(req, f, { estoqueSetores });
	const todas = linhas.map((x) => montarLinha(x, f.unidade));
	const filtrada = todas.filter((l) => (f.situacao === 'todos' ? true : f.situacao === 'abaixo_minimo' ? l.abaixo_minimo === 'S' : l.comprar > 0));
	const valor = { lista: filtrada, contexto: { ...contexto, produtos_calculados: todas.length, ms: Date.now() - inicio } };
	mapa.set(chave, { em: Date.now(), valor });
	return valor;
}

function ordenar(listaLinhas, q) {
	let campo = 'descricao';
	let dir = 1;
	try {
		const [o] = JSON.parse(q.ordem || '[]');
		if (o && filtrosNecessidade.ORDENS().has(o.campo)) { campo = o.campo === 'produto' ? 'descricao' : o.campo; dir = String(o.ordem).toLowerCase() === 'desc' ? -1 : 1; }
	} catch (e) { /* ordem inválida: a padrão */ }
	const valor = (l) => {
		const v = l[campo];
		if (v === null || v === undefined) return dir === 1 ? Infinity : -Infinity;
		return typeof v === 'string' ? v.toLocaleLowerCase('pt-BR') : v;
	};
	return [...listaLinhas].sort((a, b) => {
		const x = valor(a);
		const y = valor(b);
		if (typeof x === 'string' && typeof y === 'string') return (x.localeCompare(y, 'pt-BR') || a.produto - b.produto) * dir;
		return (x < y ? -1 : x > y ? 1 : a.produto - b.produto) * dir;
	});
}

/** Lista filtrada pelo avançado (em memória, pelo catálogo) e ordenada. Lança ErroFiltro (422). */
async function listaFinal(req, q) {
	const f = lerFiltros(q);
	const colunas = colunasGrid.colunasValidas(filtrosNecessidade.colunas(), q.colunas, await filtrosNecessidade.permitido(req));
	const { lista: calculada, contexto } = await listaCalculada(req, f, { estoqueSetores: colunas.includes('estoque_setores') });
	let linhas = calculada;
	if (q.avancado) {
		const filtro = avaliador(q.avancado, filtrosNecessidade.campos(), { permitido: await filtrosNecessidade.permitido(req) });
		linhas = linhas.filter(filtro);
	}
	return { f, linhas: ordenar(linhas, q), contexto };
}

/* ---------------------------------------------------------------- rotas */

/** GET /necessidade_compra */
async function index(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar a necessidade de compra'))) return;
		const { linhas, contexto } = await listaFinal(req, req.query);
		if (String(req.query.somente_total) === '1') return res.json({ total: linhas.length });
		const limit = req.query.limit === undefined ? 25 : parseInt(req.query.limit, 10);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const pagina = limit > 0 ? linhas.slice(offset, offset + Math.min(limit, 500)) : linhas;
		res.json({ total: linhas.length, contexto, data: pagina });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao calcular a necessidade de compra:', erro);
		res.status(500).json({ message: 'Não foi possível calcular a necessidade de compra agora. Tente novamente.' });
	}
}

/** GET /necessidade_compra/opcoes: setores, padrões e permissões da tela. */
async function opcoesTela(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar a necessidade de compra'))) return;
		const [setores, formula, param, liberados] = await Promise.all([setoresDaConta(req, []), movimentacao.estoqueReal.lerFormula(), parametrosEmpresa(), movimentacao.comum.lerFiltros({}, req.userId)]);
		// Setores para a transferência: todos os liberados e ativos (a origem não precisa entrar na necessidade de compra)
		const transferencia = liberados.setores.length ? await consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial,
				COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa
			FROM ${PRINCIPAL()}.setores s LEFT JOIN ${PRINCIPAL()}.empresas e ON e.FILIAL = s.FILIAL
			WHERE s.CODIGO IN (:setores) AND COALESCE(s.ATIVO, 'S') <> 'N' ORDER BY s.FILIAL, s.NOME`, { setores: liberados.setores }) : [];
		const chaves = ['transferir', 'custos', 'solicitacao', 'cotacao', 'orcamento', 'transferencia'];
		const valores = await Promise.all(chaves.map((k) => pode(req, k)));
		res.json({
			setores: setores.disponiveis, padrao_setores: setores.escolhidos.map((s) => s.codigo),
			setores_transferencia: transferencia.map((s) => ({ codigo: numero(s.codigo), nome: s.nome, filial: numero(s.filial), empresa: s.empresa || '' })),
			padroes: nc.PADROES, limites: nc.LIMITES, periodo: nc.mesesCompletos(hoje(), nc.PADROES.meses),
			formula: formula.componentes.filter((c) => c.ativo).map(({ chave, nome, sinal }) => ({ chave, nome, sinal })), formula_texto: formula.texto,
			considerar_compras: param.considerarCompras, casas: param.casas, empresa_login: param.filial,
			tipos_produto: filtrosNecessidade.TIPOS_PRODUTO,
			permissoes: Object.fromEntries(chaves.map((k, i) => [k, valores[i]])),
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções da necessidade de compra:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

/* ---------------------------------------------------------------- prévia */

const SQL_QTD_PEDIDO = (t) => `IF(${t}.QTDE_SEPARADA > (${t}.QUANTIDADE - ${t}.QTDE_MOV), ${t}.QTDE_SEPARADA, (${t}.QUANTIDADE - ${t}.QTDE_MOV)) * ${t}.FATOR_QTDE`;
const NOME_CLIENTE = (a) => `IF(${a}.APELIDO REGEXP '[0-9A-Za-z]', TRIM(${a}.APELIDO), TRIM(${a}.NOME))`;
const NOME_FORN = (a) => `IF(${a}.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(${a}.NOME_FANTASIA), TRIM(${a}.RAZAO_SOCIAL))`;
const LIMITE_PREVIA = 20;
const comAviso = (promessa) => promessa.catch((erro) => { console.error('[necessidade_compra] prévia:', erro.message); return []; });

/** Listas de origem dos números da prévia (unidade base). */
async function origens(req, produto, setores, periodo, f, fornecedorLinha) {
	const s = setores.length ? setores : [0];
	const [vis, visCot, visSol, visNf] = await Promise.all([filiais.condicao(req, 'CO.FILIAL'), filiais.condicao(req, 'c.FILIAL'), filiais.condicao(req, 's.FILIAL'), filiais.condicao(req, 'n.FILIAL')]);
	const r = { produto, setores: s, limite: LIMITE_PREVIA, inicio: periodo.inicio, fim: periodo.fim, acertos: f.acertos ? 1 : 0, fornecedor: fornecedorLinha || 0 };
	const [compras, vendas, os, transferencias, empenhos, consumoTipos, fornecedores, solicitacoes, cotacoes, prazos] = await Promise.all([
		comAviso(consultar(`SELECT CC.CODIGO codigo, DATE_FORMAT(CC.DATA_PEDIDO, '%Y-%m-%d') data, IF(CC.DATA_RECEB > '1900-01-01', DATE_FORMAT(CC.DATA_RECEB, '%Y-%m-%d'), NULL) previsao,
				CC.SITUACAO situacao, ${NOME_FORN('f')} fornecedor, SUM(${SQL_QTD_PEDIDO('PC')}) quantidade
			FROM ${PRINCIPAL()}.cad_comp CC JOIN ${PRINCIPAL()}.pro_comp PC ON PC.ORDEM = CC.CODIGO LEFT JOIN ${PUBLICO()}.cad_forn f ON f.CODIGO = CC.FORNECEDOR
			WHERE CC.SITUACAO IN ('AI', 'AP', 'FP') AND PC.APROVADO = 'A' AND CC.SETOR IN (:setores) AND PC.PRODUTO = :produto${vis.replace(/CO\./g, 'CC.')}
			GROUP BY CC.CODIGO HAVING quantidade > 0 ORDER BY CC.DATA_RECEB, CC.CODIGO LIMIT :limite`, r)),
		comAviso(consultar(`SELECT CO.CODIGO codigo, TRIM(CO.NUMERO) numero, DATE_FORMAT(CO.DATA_PEDIDO, '%Y-%m-%d') data, DATEDIFF(CURDATE(), CO.DATA_PEDIDO) idade,
				CO.SITUACAO situacao, ${NOME_CLIENTE('cl')} cliente, SUM(${SQL_QTD_PEDIDO('PO')} * IF(CO.TIPO = '5', -1, 1)) quantidade
			FROM ${PRINCIPAL()}.cad_orca CO JOIN ${PRINCIPAL()}.pro_orca PO ON PO.ORCAMENTO = CO.CODIGO LEFT JOIN ${PUBLICO()}.cad_clie cl ON cl.CODIGO = CO.CLIENTE
			WHERE CO.SITUACAO IN ('AI', 'AP', 'FP') AND PO.APROVADO IN ('A', 'C', 'G', 'P') AND CO.SETOR IN (:setores) AND PO.PRODUTO = :produto${vis}
			GROUP BY CO.CODIGO HAVING quantidade <> 0 ORDER BY CO.DATA_PEDIDO, CO.CODIGO LIMIT :limite`, r)),
		comAviso(consultar(`SELECT CO.CODIGO codigo, TRIM(CO.NUMERO) numero, DATE_FORMAT(CO.DATA_APROV, '%Y-%m-%d') data, DATEDIFF(CURDATE(), CO.DATA_APROV) idade,
				${NOME_CLIENTE('cl')} cliente, SUM(${SQL_QTD_PEDIDO('PO')}) quantidade
			FROM ${PRINCIPAL()}.cad_orca CO JOIN ${PRINCIPAL()}.pro_orca PO ON PO.ORCAMENTO = CO.CODIGO LEFT JOIN ${PUBLICO()}.cad_clie cl ON cl.CODIGO = CO.CLIENTE
			WHERE CO.SITUACAO = 'EA' AND CO.DATA_APROV <> '0000-00-00' AND CO.TIPO = 3 AND PO.APROVADO = 'A' AND CO.SETOR IN (:setores) AND PO.PRODUTO = :produto${vis}
			GROUP BY CO.CODIGO HAVING quantidade > 0 ORDER BY CO.DATA_APROV LIMIT :limite`, r)),
		comAviso(consultar(`SELECT M.CODIGO codigo, DATE_FORMAT(M.DATA_MOV, '%Y-%m-%d') data, M.ORIGEM origem, M.DESTINO destino, TRIM(so.NOME) origem_nome, TRIM(sd.NOME) destino_nome,
				IF(M.DESTINO IN (:setores), 'E', 'S') sentido, SUM(PM.QUANTIDADE) quantidade, MAX(TRIM(PM.UNIDADE)) unidade
			FROM ${PRINCIPAL()}.movinterno M JOIN ${PRINCIPAL()}.prod_movint PM ON PM.CODIGO = M.CODIGO
			LEFT JOIN ${PRINCIPAL()}.setores so ON so.CODIGO = M.ORIGEM LEFT JOIN ${PRINCIPAL()}.setores sd ON sd.CODIGO = M.DESTINO
			WHERE M.SITUACAO = 'A' AND M.TIPO_MOV = 'T' AND (M.DESTINO IN (:setores) OR M.ORIGEM IN (:setores)) AND NOT (M.DESTINO IN (:setores) AND M.ORIGEM IN (:setores))
				AND PM.PRODUTO = :produto
			GROUP BY M.CODIGO ORDER BY M.DATA_MOV LIMIT :limite`, r)),
		comAviso(consultar(`SELECT b.CODIGO codigo, TRIM(b.COD_PRODUCAO) numero, IF(b.PREVISAO > '1900-01-01', DATE_FORMAT(b.PREVISAO, '%Y-%m-%d'), NULL) previsao,
				SUM(IF(COALESCE(PP.UTILIZADO, 0) + COALESCE(PP.PERDIDO, 0) = 0, COALESCE(PP.QUANTIDADE, 0), COALESCE(PP.UTILIZADO, 0) + COALESCE(PP.PERDIDO, 0))) quantidade
			FROM ${PRODUCAO()}.ajuste_empenho PP JOIN ${PRODUCAO()}.producoes b ON b.CODIGO = PP.PRODUCAO
			WHERE b.SITUACAO = 'A' AND PP.SETOR IN (:setores) AND PP.PRODUTO = :produto GROUP BY b.CODIGO ORDER BY b.PREVISAO LIMIT :limite`, r)),
		comAviso(consultar(`SELECT DATE_FORMAT(m.DATA_MVTO, '%Y-%m') mes,
				CASE WHEN m.TIPO = 'F' THEN 'faturamento' WHEN m.TIPO = 'Q' THEN 'requisicao' WHEN m.TIPO = 'A' THEN 'acerto' ELSE 'producao' END origem,
				SUM(${SQL_CONSUMO()}) quantidade, COUNT(DISTINCT m.CHAVE_MVTO) documentos
			${FROM_CONSUMO(produto)} AND m.PRODUTO = :produto GROUP BY mes, origem HAVING quantidade <> 0 ORDER BY mes`, r)),
		comAviso(consultar(`SELECT fp.FORNECEDOR fornecedor, ${NOME_FORN('f')} nome, MAX(fp.ULT_CUSTO) ult_custo,
				MAX(IF(fp.ULT_COMPRA > '1900-01-01', DATE_FORMAT(fp.ULT_COMPRA, '%Y-%m-%d'), NULL)) ult_compra, MAX(f.PRAZO_PREVISAO_ENTREGA_DIAS) prazo_cadastro
			FROM ${PRINCIPAL()}.for_prod fp JOIN ${PUBLICO()}.cad_forn f ON f.CODIGO = fp.FORNECEDOR
			WHERE fp.PRODUTO = :produto GROUP BY fp.FORNECEDOR ORDER BY ult_compra DESC LIMIT :limite`, r)),
		comAviso(consultar(`SELECT s.CODIGO codigo, DATE_FORMAT(s.DATA, '%Y-%m-%d') data, s.QUANTIDADE quantidade, s.FILIAL filial,
				COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) solicitante, COALESCE(s.LIG_ID_COTACAO, 0) cotacao
			FROM ${PRINCIPAL()}.solic_compra s LEFT JOIN ${PUBLICO()}.cad_vend v ON v.CODIGO = s.SOLICITANTE
			WHERE s.SITUACAO = 'W' AND s.PRODUTO = :produto${visSol} ORDER BY s.DATA DESC LIMIT :limite`, r)),
		comAviso(consultar(`SELECT c.CODIGO codigo, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data, pc.QUANTIDADE quantidade
			FROM ${PRINCIPAL()}.pro_cota pc JOIN ${PRINCIPAL()}.cad_cota c ON c.CODIGO = pc.COTACAO
			WHERE c.SITUACAO = 'EA' AND pc.PRODUTO = :produto${visCot} ORDER BY c.CODIGO DESC LIMIT :limite`, r)),
		fornecedorLinha ? comAviso(consultar(`SELECT n.CODIGO nota, n.NUMERO_NF numero, c.CODIGO pedido, DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d') data_pedido,
				DATE_FORMAT(n.DATA_SAIDA_ENTRADA, '%Y-%m-%d') data_entrada, DATEDIFF(n.DATA_SAIDA_ENTRADA, c.DATA_PEDIDO) dias
			FROM ${PRINCIPAL()}.cad_nf n JOIN ${PRINCIPAL()}.cad_comp c ON c.CODIGO = n.PEDIDO
			WHERE n.CLI_FOR = 'F' AND n.PEDIDO > 0 AND COALESCE(n.CANCELADA, 'N') <> 'S' AND c.FORNECEDOR = :fornecedor
				AND n.DATA_SAIDA_ENTRADA >= CURDATE() - INTERVAL 12 MONTH AND c.DATA_PEDIDO > '1900-01-01'
				AND DATEDIFF(n.DATA_SAIDA_ENTRADA, c.DATA_PEDIDO) BETWEEN 0 AND 365${visNf}
			ORDER BY n.DATA_SAIDA_ENTRADA DESC LIMIT :limite`, r)) : Promise.resolve([]),
	]);
	return { compras, vendas, os, transferencias, empenhos, consumoTipos, fornecedores, solicitacoes, cotacoes, prazos };
}

/** GET /necessidade_compra/:produto — a conta passo a passo e as listas de origem (unidade exibida). */
async function previa(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar a necessidade de compra'))) return;
		const produto = inteiro(helper.verificarDecodificarPk(req.params.produto));
		if (!produto) return res.status(404).json({ message: 'Produto não encontrado.' });
		const f = { ...lerFiltros(req.query), texto: '', grupo: [], marca: [], tipo: null, fornecedor: f0(req.query), modo_fornecedor: req.query.modo_fornecedor === 'produto' ? 'produto' : 'ultimo' };
		const { linhas, contexto } = await calcularBase(req, f, { produto, estoqueSetores: true });
		if (!linhas.length) return res.status(404).json({ message: `O produto ${produto} não está na conta (inativo, com grade ou sem setor liberado para você).` });
		const x = linhas[0];
		const linha = montarLinha(x, f.unidade);
		const fator = linha.fator_exibido;
		const conv = (v) => arred(numero(v) / fator, 4);
		const o = await origens(req, produto, contexto.setores.map((s) => s.codigo), contexto.periodo, f, x.fornecedor);
		const prazosHist = await prazosHistorico(req);
		const passos = nc.explicar(x.r).map((p) => (p.unidade === x.r.unidade_base && fator !== 1 ? { ...p, valor: conv(p.valor), unidade: linha.unidade } : p));
		const custos = x.ver_custos ? null : { bloqueado: true, mensagem: mensagemPermissao('ver os custos dos produtos', PERMISSAO.custos) };
		res.json({
			...linha, contexto, passos, custos,
			conta: {
				consumo_meses: x.r.consumo.meses.map((m) => ({ mes: m.mes, quantidade: conv(m.quantidade), origens: o.consumoTipos.filter((t) => t.mes === m.mes).map((t) => ({ origem: t.origem, quantidade: conv(t.quantidade), documentos: numero(t.documentos) })) })),
				partes: x.r.disponivel.partes.map((q) => ({ ...q, valor: conv(q.valor) })),
				alvo: { ...x.r.alvo, valor: conv(x.r.alvo.valor), pela_cobertura: conv(x.r.alvo.pela_cobertura) },
				sugestao: x.r.sugestao, prazo: x.r.prazo,
			},
			estoque_setores: (x.estoque_setores || []).map((s) => ({ ...s, quantidade: conv(s.quantidade) })),
			pedidos_compra: o.compras.map((c) => ({ ...c, quantidade: conv(c.quantidade) })),
			pedidos_venda: o.vendas.map((c) => ({ ...c, quantidade: conv(c.quantidade), idade: numero(c.idade) })),
			ordens_servico: o.os.map((c) => ({ ...c, quantidade: conv(c.quantidade), idade: numero(c.idade) })),
			transferencias: o.transferencias.map((t) => ({ ...t, quantidade: numero(t.quantidade) })),
			empenhos: o.empenhos.map((e) => ({ ...e, quantidade: conv(e.quantidade) })),
			fornecedores_produto: o.fornecedores.map((fp) => {
				const pz = nc.prazoFornecedor({ historico: prazosHist.get(numero(fp.fornecedor)) || [], cadastro: fp.prazo_cadastro });
				const item = { fornecedor: numero(fp.fornecedor), nome: fp.nome, ult_compra: fp.ult_compra, prazo: pz.dias, prazo_origem: pz.origem, prazo_pedidos: pz.pedidos, da_linha: numero(fp.fornecedor) === x.fornecedor };
				if (x.ver_custos) item.ult_custo = arred(numero(fp.ult_custo) * linha.fator_compra, 4);
				return item;
			}),
			solicitacoes_aguardando: o.solicitacoes.map((s) => ({ ...s, quantidade: numero(s.quantidade) })),
			cotacoes_abertas: o.cotacoes.map((c) => ({ ...c, quantidade: numero(c.quantidade) })),
			entregas_fornecedor: o.prazos.map((p) => ({ ...p, dias: numero(p.dias) })),
			limite_listas: LIMITE_PREVIA,
		});
	} catch (erro) {
		console.error('Erro ao montar a prévia da necessidade de compra:', erro);
		res.status(500).json({ message: 'Não foi possível montar a prévia agora. Tente novamente.' });
	}
}
const f0 = (q) => inteiro(q.fornecedor);

module.exports = {
	index, opcoes: opcoesTela, previa, filtros: (req, res) => filtrosNecessidade.catalogo(req, res),
	// Usados por necessidade_compra_acoes.js
	interno: { PERMISSAO, mensagemPermissao, exigir, pode, lerFiltros, calcularBase, montarLinha, setoresDaConta, emAndamento, hoje, numero, arred, consultar, PRINCIPAL, PUBLICO },
};
