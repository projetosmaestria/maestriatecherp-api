const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const regras = require('./regras');
const catalogo = require('./catalogo');
const filtroLista = require('../filtro_lista');
const t = require('./tabelas');
const rf = require('../../geral/regras_filiais');

/*
 * Leituras das Regras de Comissão Marketplace: a estrutura das tabelas neste banco (lida uma vez por empresa), a lista
 * com o resumo de cada aplicação, a regra completa com o nome de cada item, a busca de itens para as listas e quantas
 * comissões de pedidos já foram calculadas com a regra.
 */

const semCrase = (banco) => String(banco).replace(/`/g, '');
const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;
const hoje = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const cache = bancoEmpresa.porEmpresa(() => ({ estrutura: null }));

/** { tabela: Set(colunas) } das tabelas da regra e das comissões neste banco. */
async function lerEstrutura() {
	const linhas = await b.consultar(`SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco
		AND (TABLE_NAME LIKE 'regra\\_comis\\_marketplace%' OR TABLE_NAME IN ('item_comissao_produto_marketplace', 'item_comissao_frete_marketplace', 'comissao_marketplace'))`,
	{ banco: semCrase(b.PRI()) });
	const e = {};
	linhas.forEach((l) => { (e[l.t] = e[l.t] || new Set()).add(l.c); });
	if (!e.regra_comis_marketplace) throw regras.erro(422, 'Este banco ainda não tem as tabelas de regras de comissão marketplace. Atualize o MaestriaTech desktop.');
	const faltam = t.LISTAS.filter((l) => !e[l.tabela]).map((l) => l.tabela);
	if (faltam.length) throw regras.erro(422, `Este banco não tem as tabelas ${faltam.join(', ')}. Atualize o MaestriaTech desktop.`);
	return e;
}
function estrutura() {
	const c = cache();
	if (!c.estrutura) c.estrutura = lerEstrutura().catch((e) => { c.estrutura = null; throw e; });
	return c.estrutura;
}
/** Expressão da coluna, ou o padrão quando este banco não a tem. */
const coluna = (e, tabela, nome, padrao, apelido = 'a') => (e[tabela] && e[tabela].has(nome) ? `${apelido}.${nome}` : padrao);

/*
 * De onde vêm os nomes dos itens de cada lista: `de` é o FROM (apelido "x"), `cod` o código gravado na tabela filha,
 * `grupo` o grupo (subgrupos), `nome`/`detalhe` o que a tela mostra e `texto` onde a busca procura.
 */
const FONTES = () => {
	const simples = (tabela, nome = 'NOME', extra = {}) => ({ de: `${tabela} x`, cod: 'x.CODIGO', nome: `TRIM(x.${nome})`, detalhe: 'NULL', texto: [`x.${nome}`], ...extra });
	return {
		empresas: { '': { de: `${b.PRI()}.empresas x`, cod: 'x.FILIAL', nome: "COALESCE(NULLIF(TRIM(x.RAZAO_SOCIAL), ''), TRIM(x.NOME_FANTASIA))", detalhe: 'TRIM(x.NOME_FANTASIA)', texto: ['x.RAZAO_SOCIAL', 'x.NOME_FANTASIA', 'x.NOME_REDUZ'] } },
		regioes: { '': simples(`${b.PUB()}.regioes`) },
		vendedores: { '': simples(`${b.PUB()}.cad_vend`, 'NOME', { detalhe: "NULLIF(TRIM(x.APELIDO), '')", texto: ['x.NOME', 'x.APELIDO'] }) },
		formas_pagamento: { '': simples(`${b.PUB()}.cad_fpgt`, 'DESCRICAO') },
		produtos: {
			C: { de: `${b.PUB()}.class_fiscal x`, cod: 'x.CODIGO', nome: 'TRIM(x.NCM)', detalhe: "TRIM(SUBSTRING_INDEX(x.DESCRICAO, ';', -1))", texto: ['x.NCM', 'x.DESCRICAO'] },
			G: simples(`${b.PUB()}.cad_pgru`),
			M: simples(`${b.PUB()}.cad_pmar`, 'DESCRICAO'),
			P: simples(`${b.PUB()}.cad_prod`, 'DESCRICAO', { detalhe: "NULLIF(TRIM(x.NUM_ORIGINAL), '')", texto: ['x.DESCRICAO', 'x.NUM_ORIGINAL', 'x.OUTRO_COD'] }),
			S: { de: `${b.PUB()}.subgrupos x LEFT JOIN ${b.PUB()}.cad_pgru g ON g.CODIGO = x.COD_GRUPO`, cod: 'x.CODIGO', grupo: 'x.COD_GRUPO', nome: 'TRIM(x.DESCRICAO)', detalhe: 'TRIM(g.NOME)', texto: ['x.DESCRICAO', 'g.NOME'] },
		},
	};
};
const fonte = (dimensao, lista) => (FONTES()[dimensao] || {})[lista || ''];

/** Busca da tela para incluir itens numa lista: palavras no nome (número também no código), paginada. Com `filiais`, só as empresas liberadas. */
async function buscar(dimensao, lista, q = {}, filiais = null) {
	const f = fonte(dimensao, lista);
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = ['1 = 1'];
	const porFilial = dimensao === 'empresas' ? rf.condicaoCadastro(filiais, 'x.FILIAL') : '';
	if (porFilial) where.push(porFilial);
	const params = {};
	regras.texto(q.texto).split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		params[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const ou = f.texto.map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { params[`n${i}`] = Number(p); ou.push(`${f.cod} = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const limit = Math.min(Math.max(Number(q.limit) || 20, 1), 100);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${f.de} WHERE ${where.join(' AND ')}`, params);
	const data = await b.consultar(`SELECT ${f.cod} AS codigo, ${f.grupo || '0'} AS grupo, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}
		WHERE ${where.join(' AND ')} ORDER BY ${f.nome}, ${f.cod} LIMIT ${limit} OFFSET ${offset}`, params);
	return { total: Number(tot.n), data: data.map((l) => ({ codigo: Number(l.codigo), grupo: Number(l.grupo) || 0, nome: l.nome || '', detalhe: l.detalhe || '' })) };
}

/** Itens que existem no cadastro: Set "codigo/grupo". Para conferir antes de gravar. */
async function existentes(dimensao, lista, itens, tr = null) {
	const f = fonte(dimensao, lista);
	if (!f || !itens.length) return new Set();
	const linhas = await b.consultar(`SELECT ${f.cod} AS codigo, ${f.grupo || '0'} AS grupo FROM ${f.de} WHERE ${f.cod} IN (:cods)`,
		{ cods: [...new Set(itens.map((x) => x.codigo))] }, tr);
	return new Set(linhas.map((l) => `${Number(l.codigo)}/${Number(l.grupo) || 0}`));
}

/*
 * Empresas liberadas ao usuário (`filiais`: null = todas): a regra aparece quando é geral ou tem ao menos uma empresa
 * liberada na lista; das outras ele vê só a quantidade (aplicacao.empresas.ocultas).
 */
const TABELA_EMPRESAS = t.DIMENSAO.empresas.listas[''];
const condicaoFiliais = (filiais) => rf.condicaoLista(filiais, {
	especifica: `IFNULL(a.${t.DIMENSAO.empresas.coluna}, 'G') = 'E'`, filial: `fe.${TABELA_EMPRESAS.campo}`, de: `FROM ${b.PRI()}.${TABELA_EMPRESAS.tabela} fe WHERE fe.REGRA_ID = a.ID`,
});
const empresaDe = (x) => x.codigo;
/** A regra lida (completa) é vista pelo usuário? */
const visivel = (r, filiais) => !!r && rf.listaVisivel(r.aplicacao.empresas.itens, filiais, empresaDe);
/** Empresas da regra (completa) não liberadas ao usuário. */
const ocultas = (r, filiais) => (r ? rf.separar(r.aplicacao.empresas.itens, filiais, empresaDe).ocultas : []);

const FROM = () => `FROM ${b.PRI()}.regra_comis_marketplace a`;
function colunasRegra(e) {
	const c = (nome, padrao) => coluna(e, 'regra_comis_marketplace', nome, padrao);
	return `a.ID AS id, TRIM(a.DESCRICAO) AS descricao, ${c('TIPO_REGRA', "'PRODUTO'")} AS tipo_regra, a.ATIVO AS ativo, a.PERC_COMISSAO AS perc_comissao,
		${DATA('a.DATA_VALIDADE_INICIO')} AS data_inicio, ${DATA('a.DATA_VALIDADE_FIM')} AS data_fim, ${DATA('a.DATA_CADASTRO')} AS data_cadastro,
		a.CONSIDERAR_CANCELAMENTO AS considerar_cancelamento, a.CONSIDERAR_BASE_FRETE AS considerar_base_frete, a.PERMITIR_APLICACAO_CONJUNTA AS permitir_aplicacao_conjunta,
		a.APLIC_EMPRESA, a.APLIC_REGIAO, a.APLIC_FORMAPGTO, ${c('APLIC_VENDEDOR', "'G'")} AS APLIC_VENDEDOR, a.APLIC_PRODUTO, ${c('SUBAPLIC_PROD', "'N'")} AS SUBAPLIC_PROD,
		${c('FRETE_POR_CONTA', "'C'")} AS frete_por_conta, ${c('PERC_RATEIO_FRETE_EMPRESA', '0')} AS perc_rateio_frete,
		${c('PERCENTUAL_COPARTICIP_DESCONTO', '0')} AS coparticipacao_desconto,
		a.GRUPO_ID, a.SUBGRUPO_ID, a.MARCA_ID, a.CLASS_FISCAL_ID, a.FORNECEDOR_ID`;
}

/** Linha do banco → regra no formato da tela (sem os itens). */
function paraTela(l, data = hoje()) {
	const r = {
		id: Number(l.id), descricao: l.descricao || '', tipo_regra: l.tipo_regra || 'PRODUTO', ativo: l.ativo === 'S', perc_comissao: regras.r2(l.perc_comissao),
		data_inicio: l.data_inicio || '', data_fim: l.data_fim || '', data_cadastro: l.data_cadastro || '',
		considerar_cancelamento: l.considerar_cancelamento === 'S', considerar_base_frete: l.considerar_base_frete === 'S',
		permitir_aplicacao_conjunta: l.permitir_aplicacao_conjunta === 'S', frete_por_conta: l.frete_por_conta || 'C',
		perc_rateio_frete: regras.r2(l.perc_rateio_frete), coparticipacao_desconto: regras.r2(l.coparticipacao_desconto),
	};
	r.tipo_regra_nome = t.TIPOS_REGRA[r.tipo_regra] || r.tipo_regra;
	r.frete_por_conta_nome = t.FRETE_POR_CONTA[r.frete_por_conta] || r.frete_por_conta;
	r.prioridade = regras.prioridade(l.APLIC_PRODUTO);
	r.prioridade_nome = t.PRIORIDADES[r.prioridade];
	r.situacao = regras.situacao(r, data);
	r.situacao_nome = regras.SITUACOES[r.situacao];
	return r;
}

/** Resumo de uma dimensão: { tipo, lista, texto } — "Geral", "Condicional" ou "3 em produtos". */
function resumo(dim, l, qtd) {
	const tipo = l[dim.coluna] || 'G';
	const lista = dim.sub ? (l[dim.sub] && dim.listas[l[dim.sub]] ? l[dim.sub] : '') : '';
	if (tipo !== 'E') return { tipo, lista, texto: t.APLICACOES[tipo] || tipo };
	const def = dim.listas[lista];
	return { tipo, lista, texto: def ? `${qtd || 0} em ${def.rotulo.toLowerCase()}` : 'Específica sem lista' };
}

const ORDENS = {
	id: 'a.ID', descricao: 'a.DESCRICAO', perc_comissao: 'a.PERC_COMISSAO', data_inicio: 'a.DATA_VALIDADE_INICIO', data_fim: 'a.DATA_VALIDADE_FIM',
	tipo_regra: 'a.TIPO_REGRA', prioridade: t.ORDEM_CALCULO,
};
function ordem(q) {
	try {
		const o = JSON.parse(q.ordem || '[]')[0];
		const dir = o && String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (o && o.campo === 'prioridade') return dir === 'ASC' ? `${t.ORDEM_CALCULO}, a.ID DESC` : `${t.PRIORIDADE} DESC, a.ID DESC`;
		if (o && ORDENS[o.campo]) return `${ORDENS[o.campo]} ${dir}, a.ID ${dir}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'a.ID DESC';
}

/** Quantos itens de cada lista as regras têm: Map "regra/tabela" → qtd. */
async function contarItens(ids, tr = null) {
	const qtd = new Map();
	if (!ids.length) return qtd;
	const sql = t.LISTAS.map((l) => `SELECT '${l.tabela}' AS tabela, REGRA_ID AS regra, COUNT(*) AS n FROM ${b.PRI()}.${l.tabela} WHERE REGRA_ID IN (:ids) GROUP BY REGRA_ID`).join(' UNION ALL ');
	(await b.consultar(sql, { ids }, tr)).forEach((x) => qtd.set(`${x.regra}/${x.tabela}`, Number(x.n)));
	return qtd;
}

/** Campos do filtro avançado que este banco tem. */
const camposFiltro = (e) => catalogo.campos({ PRI: b.PRI(), PUB: b.PUB() }, (coluna) => e.regra_comis_marketplace.has(coluna));
/** Catálogo do filtro avançado para a tela. */
const filtros = async () => filtroLista.paraTela(camposFiltro(await estrutura()), catalogo.opcoes(), catalogo.ATALHOS);

/** Lista: { total, data } com o resumo de cada aplicação. limit -1 = todas (exportação). */
async function listar(q = {}, { filiais = null } = {}) {
	const e = await estrutura();
	const data = hoje();
	const { sql: busca, params } = filtroLista.aplicar(regras.condicoesBusca(q, data), q.avancado, camposFiltro(e));
	const sql = [busca, condicaoFiliais(filiais)].filter(Boolean).join(' AND ');
	const [cont] = await b.consultar(`SELECT COUNT(*) AS n ${FROM()} WHERE ${sql}`, params);
	if (filtroLista.somenteTotal(q)) return { total: Number(cont.n) };
	const pedido = Number(q.limit);
	const limite = pedido === -1 ? 5000 : Math.min(Math.max(pedido || 50, 1), 500);
	const linhas = await b.consultar(`SELECT ${colunasRegra(e)} ${FROM()} WHERE ${sql} ORDER BY ${ordem(q)}
		LIMIT ${limite} OFFSET ${pedido === -1 ? 0 : Math.max(Number(q.offset) || 0, 0)}`, params);
	const qtd = await contarItens(linhas.map((l) => Number(l.id)));
	return {
		total: Number(cont.n),
		data: linhas.map((l) => {
			const r = paraTela(l, data);
			r.aplicacao = Object.fromEntries(t.DIMENSOES.map((dim) => {
				const def = dim.listas[dim.sub ? l[dim.sub] : ''];
				return [dim.chave, resumo(dim, l, def ? qtd.get(`${r.id}/${def.tabela}`) : 0)];
			}));
			return r;
		}),
	};
}

/** Itens gravados de uma lista, com os nomes. */
async function itensGravados(e, dim, lista, id, tr) {
	const def = dim.listas[lista];
	const f = fonte(dim.chave, lista);
	const tab = def.tabela;
	const valor = def.valor ? coluna(e, tab, def.valor.coluna, '0', 'f') : '0';
	const grupo = def.grupo ? `f.${def.grupo}` : '0';
	const liga = `${f.cod} = f.${def.campo}${def.grupo ? ` AND ${f.grupo} = f.${def.grupo}` : ''}`;
	const linhas = await b.consultar(`SELECT f.${def.campo} AS codigo, ${grupo} AS grupo, ${valor} AS valor, ${f.nome} AS nome, ${f.detalhe} AS detalhe
		FROM ${b.PRI()}.${tab} f LEFT JOIN (${f.de}) ON ${liga} WHERE f.REGRA_ID = :id ORDER BY f.ID`, { id }, tr);
	return linhas.map((x) => ({
		codigo: Number(x.codigo), grupo: Number(x.grupo) || 0, valor: regras.r2(x.valor), nome: x.nome || '(não encontrado)', detalhe: x.detalhe || '',
	}));
}

/** Quantos itens de comissão de pedidos foram calculados com a regra (produto e frete) e em quantos pedidos. */
async function uso(id, tr = null) {
	const e = await estrutura();
	const partes = ['item_comissao_produto_marketplace', 'item_comissao_frete_marketplace'].filter((tb) => e[tb] && e[tb].has('REGRA_COMISSAO_ID'))
		.map((tb) => `SELECT COMISSAO_MARKETPLACE_ID AS c FROM ${b.PRI()}.${tb} WHERE REGRA_COMISSAO_ID = :id`);
	if (!partes.length) return { itens: 0, pedidos: 0 };
	const pedidos = e.comissao_marketplace ? `(SELECT COUNT(DISTINCT cm.PEDIDO_ID) FROM ${b.PRI()}.comissao_marketplace cm WHERE cm.ID IN (SELECT c FROM (${partes.join(' UNION ALL ')}) u2))` : '0';
	const [r] = await b.consultar(`SELECT (SELECT COUNT(*) FROM (${partes.join(' UNION ALL ')}) u) AS itens, ${pedidos} AS pedidos`, { id: Number(id) || 0 }, tr);
	return { itens: Number(r.itens) || 0, pedidos: Number(r.pedidos) || 0 };
}

/** Regra completa (aplicação com os itens e os nomes, uso), ou null. `travar` = FOR UPDATE (gravação). `filiais`: a que o usuário não vê volta null. */
async function ler(id, tr = null, { travar = false, filiais = null } = {}) {
	const e = await estrutura();
	const [l] = await b.consultar(`SELECT ${colunasRegra(e)} ${FROM()} WHERE a.ID = :id AND a.ID > 0 ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, tr);
	if (!l) return null;
	const r = paraTela(l);
	r.aplicacao = {};
	for (const dim of t.DIMENSOES) {
		const tipo = l[dim.coluna] || 'G';
		const lista = dim.sub ? (dim.listas[l[dim.sub]] ? l[dim.sub] : '') : '';
		r.aplicacao[dim.chave] = { tipo, lista, itens: tipo === 'E' && dim.listas[lista] ? await itensGravados(e, dim, lista, r.id, tr) : [] };
	}
	if (!visivel(r, filiais)) return null;
	const empresas = rf.separar(r.aplicacao.empresas.itens, filiais, empresaDe);
	Object.assign(r.aplicacao.empresas, { itens: empresas.liberadas, ocultas: empresas.ocultas.length });
	const cond = Object.fromEntries(Object.entries(t.CONDICIONAL).map(([k, c]) => [k, Number(l[c]) || 0]));
	if (r.aplicacao.produtos.tipo === 'C') {
		const [n] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${b.PUB()}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT TRIM(DESCRICAO) FROM ${b.PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo,
			(SELECT TRIM(DESCRICAO) FROM ${b.PUB()}.cad_pmar WHERE CODIGO = :m) AS marca, (SELECT TRIM(NCM) FROM ${b.PUB()}.class_fiscal WHERE CODIGO = :c) AS classificacao_fiscal,
			(SELECT COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) FROM ${b.PUB()}.cad_forn WHERE CODIGO = :f) AS fornecedor`,
		{ g: cond.grupo, s: cond.subgrupo, m: cond.marca, c: cond.classificacao_fiscal, f: cond.fornecedor }, tr);
		cond.nomes = Object.fromEntries(Object.keys(t.CONDICIONAL).map((k) => [k, cond[k] ? n[k] || '(não encontrado)' : '']));
	}
	r.aplicacao.produtos.condicional = cond;
	r.uso = await uso(r.id, tr);
	return r;
}

/** Opções da tela. */
function opcoes() {
	return {
		tipos_regra: t.TIPOS_REGRA, frete_por_conta: t.FRETE_POR_CONTA, aplicacoes: t.APLICACOES, prioridades: t.PRIORIDADES, situacoes: regras.SITUACOES,
		padroes: t.PADROES, tamanho_descricao: t.TAMANHO_DESCRICAO,
		dimensoes: t.DIMENSOES.map((d) => ({
			chave: d.chave, rotulo: d.rotulo, aplicacoes: d.aplicacoes, padrao_lista: d.padraoLista || '',
			listas: Object.fromEntries(Object.entries(d.listas).map(([k, l]) => [k, { rotulo: l.rotulo, grupo: !!l.grupo, valor: l.valor ? { rotulo: l.valor.rotulo, maximo: l.valor.maximo } : null }])),
		})),
	};
}

module.exports = { condicaoFiliais, visivel, ocultas, estrutura, coluna, fonte, buscar, existentes, listar, ler, uso, opcoes, filtros, contarItens };
