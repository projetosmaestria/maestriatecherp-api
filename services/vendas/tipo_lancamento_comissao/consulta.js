const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const regras = require('./regras');
const catalogo = require('./catalogo');
const filtroLista = require('../filtro_lista');
const t = require('./tabelas');

/*
 * Leituras dos Tipos de Lançamento de Comissão Marketplace: os valores que o ENUM de cada coluna aceita neste banco
 * (lidos uma vez por empresa), as opções da tela, a lista (consulta do desktop, com os nomes dos cadastros) e o tipo
 * com quantas comissões o usam (comissao_marketplace.TIPO_LANCAMENTO_ID).
 */

const semCrase = (banco) => String(banco).replace(/`/g, '');
const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;
const cache = bancoEmpresa.porEmpresa(() => ({ aceitos: null }));

async function lerAceitos() {
	const linhas = await b.consultar(`SELECT COLUMN_NAME AS c, COLUMN_TYPE AS t FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'tipo_lancamento_comis_marketplace'`, { banco: semCrase(b.PRI()) });
	if (!linhas.length) throw regras.erro(422, 'Este banco ainda não tem a tabela de tipos de lançamento de comissão marketplace. Atualize o MaestriaTech desktop.');
	return regras.valoresDoBanco(Object.fromEntries(linhas.map((l) => [l.c, l.t])));
}
/** { campo: Map(código -> literal) } deste banco. */
function aceitos() {
	const c = cache();
	if (!c.aceitos) c.aceitos = lerAceitos().catch((e) => { c.aceitos = null; throw e; });
	return c.aceitos;
}

const FROM = () => `FROM ${b.PRI()}.tipo_lancamento_comis_marketplace a
	LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = a.FORNECEDOR_ID AND a.FORNECEDOR_ID > 0
	LEFT JOIN ${b.PRI()}.plano_financeiro p ON p.CODIGO = a.PLANO_FINANCEIRO_ID AND a.PLANO_FINANCEIRO_ID > 0
	LEFT JOIN ${b.PRI()}.centro_custo c ON c.CODIGO = a.CENTRO_CUSTO_ID AND a.CENTRO_CUSTO_ID > 0
	LEFT JOIN ${b.FIN()}.tip_rece tp ON tp.CODIGO = a.TIPO_PAGAMENTO_ID AND a.TIPO_PAGAMENTO_ID > 0
	LEFT JOIN ${b.FIN()}.ct_mvto ct ON ct.CODIGO = a.CONTA_ID AND a.CONTA_ID > 0`;
const COLUNAS = `a.ID AS id, TRIM(a.DESCRICAO) AS descricao, a.ATIVO AS ativo, ${DATA('a.DATA_CADASTRO')} AS data_cadastro, a.TIPO_VALOR AS tipo_valor,
	TRIM(a.FORMA_LANCAMENTO) AS forma_lancamento, a.LAYOUT_MARKETPLACE_CONCILIACAO AS layout, a.TIPO_CONCILIACAO AS tipo_conciliacao,
	a.TIPO_COMISSAO_MARKETPLACE AS tipo_comissao, a.FORNECEDOR_ID AS fornecedor, TRIM(COALESCE(NULLIF(TRIM(f.RAZAO_SOCIAL), ''), f.NOME_FANTASIA)) AS fornecedor_nome,
	a.PLANO_FINANCEIRO_ID AS plano_financeiro, TRIM(p.NOME) AS plano_financeiro_nome, a.CENTRO_CUSTO_ID AS centro_custo, TRIM(c.NOME) AS centro_custo_nome,
	a.TIPO_PAGAMENTO_ID AS tipo_pagamento, TRIM(tp.NOME) AS tipo_pagamento_nome, tp.FILIAL AS tipo_pagamento_empresa, a.CONTA_ID AS conta, TRIM(ct.NOME) AS conta_nome`;

function paraTela(l) {
	const nome = (codigo, n) => (Number(codigo) > 0 ? n || '(não encontrado)' : '');
	return {
		...l, id: Number(l.id), ativo: l.ativo === 'S', descricao: l.descricao || '',
		fornecedor: Number(l.fornecedor) || 0, plano_financeiro: Number(l.plano_financeiro) || 0, centro_custo: Number(l.centro_custo) || 0,
		tipo_pagamento: Number(l.tipo_pagamento) || 0, conta: Number(l.conta) || 0,
		fornecedor_nome: nome(l.fornecedor, l.fornecedor_nome), plano_financeiro_nome: nome(l.plano_financeiro, l.plano_financeiro_nome),
		centro_custo_nome: nome(l.centro_custo, l.centro_custo_nome), tipo_pagamento_nome: nome(l.tipo_pagamento, l.tipo_pagamento_nome), conta_nome: nome(l.conta, l.conta_nome),
		tipo_valor_nome: regras.rotulo('tipo_valor', l.tipo_valor), forma_lancamento_nome: regras.rotulo('forma_lancamento', l.forma_lancamento),
		layout_nome: regras.rotulo('layout', l.layout), tipo_conciliacao_nome: regras.rotulo('tipo_conciliacao', l.tipo_conciliacao),
		tipo_comissao_nome: regras.rotulo('tipo_comissao', l.tipo_comissao),
	};
}

const ORDENS = {
	id: 'a.ID', descricao: 'a.DESCRICAO', layout: 'a.LAYOUT_MARKETPLACE_CONCILIACAO', forma_lancamento: 'a.FORMA_LANCAMENTO', tipo_comissao: 'a.TIPO_COMISSAO_MARKETPLACE',
	tipo_conciliacao: 'a.TIPO_CONCILIACAO', tipo_valor: 'a.TIPO_VALOR', ativo: 'a.ATIVO', data_cadastro: 'a.DATA_CADASTRO',
};
function ordem(q) {
	try {
		const o = JSON.parse(q.ordem || '[]')[0];
		const dir = o && String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (o && ORDENS[o.campo]) return `${ORDENS[o.campo]} ${dir}, a.ID ${dir}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'a.ID DESC';
}

/** Opções da tela: os valores aceitos pelo banco (na ordem do desktop) e os padrões do tipo novo. */
async function opcoes() {
	return { ...regras.opcoes(await aceitos()), padroes: t.PADROES, tamanho_descricao: t.TAMANHO_DESCRICAO };
}

/** Catálogo do filtro avançado para a tela. */
const camposFiltro = () => catalogo.campos({ PRI: b.PRI() });
const filtros = async () => filtroLista.paraTela(camposFiltro(), catalogo.opcoes(await opcoes()), catalogo.ATALHOS);

/** Lista: { total, data }. limit -1 = todos (exportação). */
async function listar(q = {}) {
	const { sql, params } = filtroLista.aplicar(regras.condicoesBusca(q), q.avancado, camposFiltro());
	const [cont] = await b.consultar(`SELECT COUNT(*) AS n ${FROM()} WHERE ${sql}`, params);
	if (filtroLista.somenteTotal(q)) return { total: Number(cont.n) };
	const pedido = Number(q.limit);
	const limite = pedido === -1 ? 5000 : Math.min(Math.max(pedido || 50, 1), 500);
	const linhas = await b.consultar(`SELECT ${COLUNAS} ${FROM()} WHERE ${sql} ORDER BY ${ordem(q)} LIMIT ${limite} OFFSET ${pedido === -1 ? 0 : Math.max(Number(q.offset) || 0, 0)}`, params);
	return { total: Number(cont.n), data: linhas.map(paraTela) };
}

/** Quantas comissões de pedidos usam o tipo. */
async function uso(id, tr = null) {
	const [r] = await b.consultar(`SELECT COUNT(*) AS n FROM ${b.PRI()}.comissao_marketplace WHERE TIPO_LANCAMENTO_ID = :id`, { id: Number(id) || 0 }, tr)
		.catch(() => [{ n: 0 }]); // banco sem a tabela de comissões: nada usa
	return Number(r.n) || 0;
}

/** Tipo de lançamento (com a trava opcional e o uso), ou null. */
async function ler(id, tr = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT ${COLUNAS} ${FROM()} WHERE a.ID = :id AND a.ID <> 0`, { id: Number(id) || 0 }, tr);
	if (!l) return null;
	if (travar) await b.consultar(`SELECT ID FROM ${b.PRI()}.tipo_lancamento_comis_marketplace WHERE ID = :id FOR UPDATE`, { id: l.id }, tr);
	return { ...paraTela(l), comissoes: await uso(l.id, tr) };
}

module.exports = { aceitos, opcoes, filtros, listar, ler, uso };
