const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { inteiro, r2 } = require('../../../utils/valores');
const regras = require('./regras');
const calculo = require('./calculo');
const catalogo = require('./catalogo');
const filtroLista = require('../filtro_lista');
const t = require('./tabelas');

/*
 * Leituras do Gerenciador de Comissão Marketplace: estrutura do banco (lida uma vez por empresa), opções da tela, a
 * lista com os totais (a consulta do desktop), o lançamento com os itens calculados (o "Detalhes..." do desktop) e o
 * pedido para o lançamento manual.
 */

const semCrase = (banco) => String(banco).replace(/`/g, '');
const DATA_HORA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00 00:00:00'), '%Y-%m-%d %H:%i')`;
const cache = bancoEmpresa.porEmpresa(() => ({ estrutura: null }));

async function lerEstrutura() {
	const banco = semCrase(b.PRI());
	const linhas = await b.consultar(`SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco
		AND (TABLE_NAME IN ('comissao_marketplace', 'item_comissao_produto_marketplace', 'item_comissao_frete_marketplace', 'tipo_lancamento_comis_marketplace', 'for_prod')
			OR (TABLE_NAME = 'cad_orca' AND COLUMN_NAME IN ('PRECODE', 'ANYMARKET', 'PLUG4MARKET_ID', 'ID_INTERNA', 'VALOR_FRETE', 'FORMA_PAGAMENTO')))`, { banco });
	const e = {};
	linhas.forEach((l) => { (e[l.t] = e[l.t] || new Set()).add(l.c.toUpperCase()); });
	if (!e.comissao_marketplace) throw regras.erro(422, 'Este banco ainda não tem as tabelas de comissão marketplace. Atualize o MaestriaTech desktop.');
	return {
		tipos: !!e.tipo_lancamento_comis_marketplace, itens: !!e.item_comissao_produto_marketplace && !!e.item_comissao_frete_marketplace,
		fornecedores: !!e.for_prod, pedido: e.cad_orca || new Set(),
	};
}
/** Estrutura do banco, lida uma vez por empresa. */
function estrutura() {
	const c = cache();
	if (!c.estrutura) c.estrutura = lerEstrutura().catch((e) => { c.estrutura = null; throw e; });
	return c.estrutura;
}
const colPedido = (e, col, padrao) => (e.pedido.has(col) ? `co.${col}` : padrao);

function fonte(e) {
	return `FROM ${b.PRI()}.comissao_marketplace cm
		LEFT JOIN ${b.PRI()}.cad_orca co ON co.CODIGO = cm.PEDIDO_ID
		LEFT JOIN ${b.PRI()}.empresas emp ON emp.FILIAL = co.FILIAL
		LEFT JOIN ${b.PUB()}.cad_vend cv ON cv.CODIGO = cm.VENDEDOR_MARKETPLACE_ID
		${e.tipos ? `LEFT JOIN ${b.PRI()}.tipo_lancamento_comis_marketplace tp ON tp.ID = cm.TIPO_LANCAMENTO_ID AND cm.TIPO_LANCAMENTO_ID > 0`
		: 'LEFT JOIN (SELECT NULL AS ID, NULL AS DESCRICAO, NULL AS FORMA_LANCAMENTO, NULL AS TIPO_VALOR) tp ON 1 = 0'}`;
}

const colunas = (e) => `cm.ID AS id, ${DATA_HORA('cm.DATA_CADASTRO')} AS cadastro, cm.PEDIDO_ID AS pedido, ${colPedido(e, 'ID_INTERNA', "''")} AS id_interna,
	co.FILIAL AS empresa, TRIM(emp.NOME_REDUZ) AS empresa_nome, ${DATA_HORA('co.DATA_CADASTRO')} AS pedido_cadastro, co.SITUACAO AS pedido_situacao,
	cm.TIPO AS tipo, COALESCE(cm.TIPO_LANCAMENTO_ID, 0) AS tipo_lancamento, TRIM(tp.DESCRICAO) AS tipo_lancamento_nome, TRIM(tp.FORMA_LANCAMENTO) AS forma_lancamento,
	tp.TIPO_VALOR AS tipo_valor, cm.VENDEDOR_MARKETPLACE_ID AS vendedor, COALESCE(NULLIF(TRIM(cv.APELIDO), ''), TRIM(cv.NOME)) AS vendedor_nome,
	cm.API_INTEGRACAO AS api, cm.PARCELA AS parcela, cm.VALOR_BASE_CALCULO AS base, cm.VALOR_COMISSAO AS comissao,
	${DATA_HORA('cm.DATA_LIBERACAO_COMISSAO')} AS liberacao, ${DATA_HORA('cm.DATA_PAGAMENTO_COMISSAO')} AS pagamento, ${DATA_HORA('cm.DATA_CANCELAMENTO_COMISSAO')} AS cancelamento,
	COALESCE(cm.CONCILIACAO_FINANCEIRO_MKTP_ID, 0) AS conciliacao, cm.IDENTIFICADO_CONCILIACAO AS identificado_conciliacao`;

function paraTela(l) {
	const base = r2(l.base);
	const comissao = r2(l.comissao);
	const origem = regras.origem(l);
	const datas = (v) => (v && !v.startsWith('0000') && !v.startsWith('1899') ? v : '');
	return {
		id: Number(l.id), cadastro: datas(l.cadastro), pedido: Number(l.pedido) || 0, id_interna: l.id_interna ? String(l.id_interna).trim() : '',
		empresa: Number(l.empresa) || 0, empresa_nome: l.empresa_nome || '', pedido_cadastro: datas(l.pedido_cadastro), pedido_situacao: l.pedido_situacao || '',
		tipo: l.tipo, tipo_nome: t.TIPOS[l.tipo] || l.tipo, tipo_lancamento: Number(l.tipo_lancamento) || 0, tipo_lancamento_nome: l.tipo_lancamento_nome || '',
		tipo_valor: l.tipo_valor || '', vendedor: Number(l.vendedor) || 0, vendedor_nome: l.vendedor_nome || '', api: l.api, api_nome: t.APIS[l.api] || l.api,
		parcela: Number(l.parcela) || 1, base, comissao, percentual: base ? r2((comissao / base) * 100) : null,
		liberacao: datas(l.liberacao), pagamento: datas(l.pagamento), cancelamento: datas(l.cancelamento),
		conciliacao: Number(l.conciliacao) || 0, identificado_conciliacao: l.identificado_conciliacao === 'S',
		origem, origem_nome: t.ORIGENS[origem], bloqueio: regras.bloqueio({ ...l, tipo_lancamento: l.tipo_lancamento }),
	};
}

const ORDENS = {
	cadastro: 'cm.DATA_CADASTRO', pedido: 'cm.PEDIDO_ID', tipo: 'cm.TIPO', vendedor: 'vendedor_nome', api: 'cm.API_INTEGRACAO', base: 'cm.VALOR_BASE_CALCULO',
	comissao: 'cm.VALOR_COMISSAO', liberacao: 'cm.DATA_LIBERACAO_COMISSAO', pagamento: 'cm.DATA_PAGAMENTO_COMISSAO', empresa: 'co.FILIAL',
};
// Ordem do desktop: cadastro da comissão, pedido e tipo (decrescente)
const ORDEM_DESKTOP = 'cm.DATA_CADASTRO, cm.PEDIDO_ID, cm.TIPO DESC, cm.ID';
function ordem(q) {
	try {
		const o = JSON.parse(q.ordem || '[]')[0];
		const dir = o && String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (o && ORDENS[o.campo]) return `${ORDENS[o.campo]} ${dir}, cm.ID ${dir}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return ORDEM_DESKTOP;
}

/** Campos do filtro avançado que este banco tem. */
const camposFiltro = (e) => catalogo.campos((coluna) => e.pedido.has(coluna));

/** Lista: { total, totais: { quantidade, base, comissao }, data }. limit -1 = até 20.000 (exportação). */
async function listar(q = {}, { filiais = '' } = {}) {
	const e = await estrutura();
	const f = regras.normalizarFiltros(q);
	const { sql, params } = filtroLista.aplicar(regras.condicoes(f, { filiais }), q.avancado, camposFiltro(e));
	const [cont] = await b.consultar(`SELECT COUNT(*) AS n, COALESCE(SUM(cm.VALOR_BASE_CALCULO), 0) AS base, COALESCE(SUM(cm.VALOR_COMISSAO), 0) AS comissao
		${fonte(e)} WHERE ${sql}`, params);
	if (filtroLista.somenteTotal(q)) return { total: Number(cont.n) };
	const pedido = Number(q.limit);
	const limite = pedido === -1 ? 20000 : Math.min(Math.max(pedido || 50, 1), 500);
	const linhas = await b.consultar(`SELECT ${colunas(e)} ${fonte(e)} WHERE ${sql} ORDER BY ${ordem(q)}
		LIMIT ${limite} OFFSET ${pedido === -1 ? 0 : Math.max(Number(q.offset) || 0, 0)}`, params);
	return { total: Number(cont.n), totais: { quantidade: Number(cont.n), base: r2(cont.base), comissao: r2(cont.comissao) }, data: linhas.map(paraTela) };
}

/** Itens calculados do lançamento (produto ou frete), com o produto e a regra. */
async function itensDoLancamento(id, tr = null) {
	const e = await estrutura();
	if (!e.itens) return [];
	const linhas = await b.consultar(`SELECT 'produto' AS origem, i.REGRA_COMISSAO_ID AS regra, TRIM(r.DESCRICAO) AS regra_nome, i.PRODUTO_ID AS produto,
			TRIM(p.DESCRICAO) AS produto_nome, i.ITEM_PEDIDO AS item, i.VALOR_BASE_CALCULO AS base, i.VALOR_COMISSAO AS comissao
		FROM ${b.PRI()}.item_comissao_produto_marketplace i LEFT JOIN ${b.PRI()}.regra_comis_marketplace r ON r.ID = i.REGRA_COMISSAO_ID
		LEFT JOIN ${b.PUB()}.cad_prod p ON p.CODIGO = i.PRODUTO_ID WHERE i.COMISSAO_MARKETPLACE_ID = :id
		UNION ALL
		SELECT 'frete', i.REGRA_COMISSAO_ID, TRIM(r.DESCRICAO), 0, NULL, 0, i.VALOR_BASE_CALCULO, i.VALOR_COMISSAO
		FROM ${b.PRI()}.item_comissao_frete_marketplace i LEFT JOIN ${b.PRI()}.regra_comis_marketplace r ON r.ID = i.REGRA_COMISSAO_ID
		WHERE i.COMISSAO_MARKETPLACE_ID = :id ORDER BY item, regra`, { id }, tr);
	return linhas.map((x) => {
		const base = r2(x.base);
		return { ...x, regra: Number(x.regra) || 0, regra_nome: x.regra_nome || '', produto: Number(x.produto) || 0, produto_nome: x.produto_nome || '', item: Number(x.item) || 0,
			base, comissao: r2(x.comissao), percentual: base ? r2((r2(x.comissao) / base) * 100) : null };
	});
}

/** Lançamento com os itens calculados (null quando não existe ou é de empresa não liberada). `travar` = FOR UPDATE. */
async function ler(id, { filiais = '', tr = null, travar = false } = {}) {
	const e = await estrutura();
	const [l] = await b.consultar(`SELECT ${colunas(e)} ${fonte(e)} WHERE cm.ID = :id AND cm.ID > 0${filiais} ${travar ? 'FOR UPDATE' : ''}`, { id: inteiro(id) }, tr);
	if (!l) return null;
	return { ...paraTela(l), itens: await itensDoLancamento(Number(l.id), tr) };
}

/** Tipos de lançamento manuais ativos (o combo do desktop), com o tipo de comissão e débito/crédito. */
async function tiposManuais() {
	const e = await estrutura();
	if (!e.tipos) return [];
	const l = await b.consultar(`SELECT ID AS id, TRIM(DESCRICAO) AS descricao, TIPO_COMISSAO_MARKETPLACE AS tipo_comissao, TIPO_VALOR AS tipo_valor
		FROM ${b.PRI()}.tipo_lancamento_comis_marketplace WHERE ATIVO = 'S' AND TRIM(FORMA_LANCAMENTO) = 'MANUAL' AND ID > 0 ORDER BY ID`);
	return l.map((x) => ({ ...x, id: Number(x.id), tipo_comissao_nome: t.TIPOS[x.tipo_comissao] || x.tipo_comissao }));
}

/** Tipo de lançamento para conferir o manual: { ativo, forma, tipo_comissao } ou null. */
async function tipoLancamento(id, tr = null) {
	const e = await estrutura();
	if (!e.tipos || !inteiro(id)) return null;
	const [l] = await b.consultar(`SELECT ATIVO AS ativo, TRIM(FORMA_LANCAMENTO) AS forma, TIPO_COMISSAO_MARKETPLACE AS tipo_comissao
		FROM ${b.PRI()}.tipo_lancamento_comis_marketplace WHERE ID = :id`, { id: inteiro(id) }, tr);
	return l ? { ativo: l.ativo === 'S', forma: l.forma, tipo_comissao: l.tipo_comissao } : null;
}

/** Pedido para o lançamento manual: empresa, vendedor, API e as comissões que já tem (null se não existe ou não é liberado). */
async function pedido(codigoOuInterno, { filiais = '', tr = null } = {}) {
	const e = await estrutura();
	const chave = String(codigoOuInterno || '').trim();
	if (!chave) return null;
	const [p] = await b.consultar(`SELECT co.CODIGO AS codigo, ${colPedido(e, 'ID_INTERNA', "''")} AS id_interna, co.FILIAL AS empresa, TRIM(emp.NOME_REDUZ) AS empresa_nome,
			co.SITUACAO AS situacao, ${DATA_HORA('co.DATA_CADASTRO')} AS cadastro, co.VENDEDOR AS vendedor, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) AS vendedor_nome,
			${colPedido(e, 'PRECODE', "'N'")} AS precode, ${colPedido(e, 'ANYMARKET', "'N'")} AS anymarket, ${colPedido(e, 'PLUG4MARKET_ID', "''")} AS plug4market_id
		FROM ${b.PRI()}.cad_orca co LEFT JOIN ${b.PRI()}.empresas emp ON emp.FILIAL = co.FILIAL LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = co.VENDEDOR
		WHERE co.CODIGO > 0 AND (co.CODIGO = :codigo${e.pedido.has('ID_INTERNA') ? ' OR co.ID_INTERNA = :interno' : ''})${filiais}
		ORDER BY co.CODIGO = :codigo DESC LIMIT 1`, { codigo: /^\d{1,10}$/.test(chave) ? Number(chave) : -1, interno: chave }, tr);
	if (!p) return null;
	const [c] = await b.consultar(`SELECT COUNT(*) AS n, COALESCE(SUM(VALOR_COMISSAO), 0) AS total FROM ${b.PRI()}.comissao_marketplace WHERE PEDIDO_ID = :p`, { p: p.codigo }, tr);
	return {
		codigo: Number(p.codigo), id_interna: p.id_interna ? String(p.id_interna).trim() : '', empresa: Number(p.empresa) || 0, empresa_nome: p.empresa_nome || '',
		situacao: p.situacao, cadastro: p.cadastro || '', vendedor: Number(p.vendedor) || 0, vendedor_nome: p.vendedor_nome || '', api: calculo.apiDoPedido(p),
		comissoes: Number(c.n) || 0, comissoes_total: r2(c.total),
	};
}

/** Empresas liberadas ao usuário: [{ codigo, texto }]. */
async function empresasLiberadas({ filiais = '' } = {}) {
	const empresas = await b.consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome, TRIM(RAZAO_SOCIAL) AS razao FROM ${b.PRI()}.empresas
		WHERE FILIAL > 0${filiais.replace(/co\.FILIAL/g, 'FILIAL')} ORDER BY FILIAL`);
	return empresas.map((x) => ({ codigo: Number(x.codigo), texto: `${String(x.codigo).padStart(3, '0')} - ${x.nome || x.razao || ''}` }));
}

/** Catálogo do filtro avançado para a tela. */
async function filtros(usuario = {}) {
	const [e, empresas] = await Promise.all([estrutura(), empresasLiberadas(usuario)]);
	return filtroLista.paraTela(camposFiltro(e), catalogo.opcoes(empresas), catalogo.ATALHOS);
}

/** Empresas liberadas ao usuário, tipos, APIs, origens, períodos e os tipos de lançamento manuais. */
async function opcoes(usuario = {}) {
	return {
		empresas: await empresasLiberadas(usuario),
		tipos: t.TIPOS, apis: t.APIS, origens: t.ORIGENS, periodos: Object.fromEntries(Object.entries(t.PERIODOS).map(([k, p]) => [k, p.rotulo])),
		tipos_manuais: await tiposManuais(), limite_recalculo: t.LIMITE_RECALCULO, maximo_dias_recalculo: t.MAXIMO_DIAS_RECALCULO,
	};
}

module.exports = { estrutura, fonte, colunas, paraTela, listar, ler, itensDoLancamento, tiposManuais, tipoLancamento, pedido, opcoes, filtros };
