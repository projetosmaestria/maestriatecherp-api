const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras das regras de desconto: listagem com o resumo de produtos, empresas e validade, a regra completa (com o
 * nome de cada item das listas) e os nomes dos itens, que também servem para conferir os códigos ao gravar.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();

function condicoes(q, filiais = null) {
	const where = ['1 = 1'];
	const porFilial = condicaoFiliais(filiais);
	if (porFilial) where.push(porFilial);
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`r.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.ID = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ords = cat.ORDENACOES();
		if (pedida && pedida.campo === 'prioridade') return direcao === 'ASC' ? cat.ORDEM_DESKTOP : `${cat.PRIORIDADE} DESC, r.DESCRICAO`;
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, r.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, r.ID ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return cat.ORDEM_DESKTOP;
}

const num = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (v) => {
	const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t.split('-').reverse().join('/') : '';
};
const dataIso = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');
/*
 * Empresas (filiais) liberadas ao usuário (utils/filiais_usuario.js: null = todas, [] = nenhuma). A regra pertence a
 * empresas só quando é "Empresas específicas": o usuário vê as regras de todas as empresas e as específicas com ao menos
 * uma empresa liberada; das outras empresas da regra ele vê só a quantidade (ficam na regra ao gravar).
 */
const ESPECIFICA = "IFNULL(r.APLICACAO_EMPRESA, 'GERAL') = 'ESPECIFICO'";
function condicaoFiliais(filiais) {
	if (filiais === null || filiais === undefined) return '';
	const lista = filiais.map(Number).filter(Number.isInteger);
	if (!lista.length) return `NOT ${ESPECIFICA}`;
	return `(NOT ${ESPECIFICA} OR EXISTS (SELECT 1 FROM ${PUB()}.empresas_regra_desconto fe WHERE fe.REGRA_DESCONTO_ID = r.ID AND fe.EMPRESA_ID IN (${lista.join(',')})))`;
}
/** Separa as empresas da regra em { liberadas, ocultas } (códigos ou objetos com `codigo`). */
function separarEmpresas(empresas, filiais) {
	if (filiais === null || filiais === undefined) return { liberadas: empresas, ocultas: [] };
	const permitidas = new Set(filiais.map(Number));
	const codigo = (e) => Number(typeof e === 'object' ? e.codigo : e);
	return { liberadas: empresas.filter((e) => permitidas.has(codigo(e))), ocultas: empresas.filter((e) => !permitidas.has(codigo(e))) };
}
const textoOcultas = (n) => (n ? `${n} empresa${n === 1 ? '' : 's'} não liberada${n === 1 ? '' : 's'} para você` : '');

const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Textos da regra usados na grid, na prévia, na exportação e no log. */
function textos(c) {
	const desconto = c.TIPO_DESCONTO === 'VALOR' ? `R$ ${num(c.VALOR_DESCONTO)}` : `${num(c.VALOR_DESCONTO)}%`;
	const qtd = Number(c.QUANTIDADE_PRODUTOS) || 0;
	const plural = `${qtd} produto${qtd === 1 ? '' : 's'}`;
	const quantidade = c.TIPO_QUANTIDADE_PRODUTOS === 'CADA' ? `A cada ${plural}` : qtd ? `Acima de ${plural}` : 'Qualquer quantidade';
	const aplicar = c.APLICAR_PRODUTOS === 'ULTIMO' ? 'Somente no último produto' : 'Em todos os produtos';
	const data = c.VALIDADE_DESCONTO === 'DEFINIDA' ? dataIso(c.DATA_VALIDADE_DESCONTO) : '';
	const validade = data
		? { situacao: data >= hoje() ? 'V' : 'E', texto: `${data >= hoje() ? 'Até' : 'Encerrada em'} ${dataBr(data)}`, data }
		: { situacao: 'I', texto: 'Indefinida', data: '' };
	return { desconto, quantidade, aplicar, validade };
}

/** Resumo dos produtos para a grid: { tipo, texto } — "Geral", "Condicional" ou "3 em produtos". */
function resumoProdutos(c, qtd) {
	const tipo = c.APLICACAO_PRODUTO;
	if (tipo !== 'E') return { tipo, texto: regras.APLICACOES[tipo] || tipo };
	const lista = regras.LISTAS[c.SUBAPLICACAO_PRODUTO] || regras.LISTAS.P;
	return { tipo, texto: `${qtd || 0} em ${lista.rotulo.toLowerCase()}` };
}

/** Listagem: { total, data }. */
async function listar(q, { extras = [], filiais = null } = {}) {
	const cond = condicoes(q, filiais);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PUB()}.regras_desconto r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.*, ${cat.PRIORIDADE} AS prioridade ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PUB()}.regras_desconto r WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const ids = linhas.map((l) => Number(l.ID));
	const itens = ids.length ? await b.consultar(`SELECT REGRA_DESCONTO_ID AS id, COUNT(*) AS qtd FROM ${PUB()}.itens_regra_desconto
		WHERE REGRA_DESCONTO_ID IN (:ids) AND TIPO = 'P' GROUP BY REGRA_DESCONTO_ID`, { ids }) : [];
	const qtd = new Map(itens.map((x) => [Number(x.id), Number(x.qtd)]));
	const empresas = ids.length ? await b.consultar(`SELECT e.REGRA_DESCONTO_ID AS id, e.EMPRESA_ID AS codigo, ${NOME_EMPRESA('x')} AS nome
		FROM ${PUB()}.empresas_regra_desconto e LEFT JOIN ${PRI()}.empresas x ON x.FILIAL = e.EMPRESA_ID WHERE e.REGRA_DESCONTO_ID IN (:ids) ORDER BY e.EMPRESA_ID`, { ids }) : [];
	const data = linhas.map((l) => {
		const t = textos(l);
		const daRegra = separarEmpresas(empresas.filter((e) => Number(e.id) === Number(l.ID)), filiais);
		const proprias = daRegra.liberadas.map((e) => `${e.codigo} - ${e.nome || '(não encontrada)'}`);
		const ocultas = textoOcultas(daRegra.ocultas.length);
		return {
			codigo: Number(l.ID), descricao: l.DESCRICAO, prioridade: Number(l.prioridade), tipo_desconto: l.TIPO_DESCONTO, valor_desconto: b.r2(l.VALOR_DESCONTO),
			tipo_quantidade: l.TIPO_QUANTIDADE_PRODUTOS, quantidade: Number(l.QUANTIDADE_PRODUTOS) || 0, aplicar_produtos: l.APLICAR_PRODUTOS,
			texto_desconto: t.desconto, texto_quantidade: t.quantidade, texto_aplicar: t.aplicar, validade: t.validade,
			produtos: resumoProdutos(l, qtd.get(Number(l.ID))),
			empresas: l.APLICACAO_EMPRESA === 'ESPECIFICO'
				? { tipo: 'ESPECIFICO', texto: [proprias.join(', '), ocultas && `+ ${ocultas}`].filter(Boolean).join(' ') || 'Nenhuma empresa na lista', itens: proprias, ocultas: daRegra.ocultas.length }
				: { tipo: 'GERAL', texto: 'Todas', itens: [] },
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

const NOME_EMPRESA = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_FANTASIA), ''), TRIM(${a}.NOME_REDUZ))`;

/*
 * De onde vêm os itens de cada lista (código da SUBAPLICACAO_PRODUTO, e "empresas"). `de` é o FROM (apelido "x"),
 * `cod` e `aux` as expressões gravadas (COD_ITEM e AUX), `nome`/`detalhe` o que a tela mostra e `texto` onde a busca
 * procura. Usado para os nomes das listas gravadas e para a busca da tela.
 */
const FONTES = () => {
	const simples = (tabela, nome = 'NOME') => ({ de: `${tabela} x`, cod: 'x.CODIGO', aux: '0', nome: `TRIM(x.${nome})`, detalhe: 'NULL', texto: [`x.${nome}`] });
	return {
		P: {
			...simples(`${PUB()}.cad_prod`, 'DESCRICAO'), texto: ['x.DESCRICAO', 'x.NUM_FABRICANTE', 'x.NUM_ORIGINAL'],
			detalhe: "NULLIF(CONCAT_WS(' · ', NULLIF(CONCAT('Fabr.: ', TRIM(x.NUM_FABRICANTE)), 'Fabr.: '), NULLIF(CONCAT('Orig.: ', TRIM(x.NUM_ORIGINAL)), 'Orig.: ')), '')",
		},
		C: { de: `${PUB()}.class_fiscal x`, cod: 'x.CODIGO', aux: '0', nome: 'TRIM(x.NCM)', detalhe: "TRIM(SUBSTRING_INDEX(x.DESCRICAO, ';', -1))", texto: ['x.NCM', 'x.DESCRICAO'] },
		G: simples(`${PUB()}.cad_pgru`),
		M: simples(`${PUB()}.cad_pmar`, 'DESCRICAO'),
		S: { de: `${PUB()}.subgrupos x LEFT JOIN ${PUB()}.cad_pgru g ON g.CODIGO = x.COD_GRUPO`, cod: 'x.CODIGO', aux: 'x.COD_GRUPO', nome: 'TRIM(x.DESCRICAO)', detalhe: "CONCAT('Grupo ', x.COD_GRUPO, ' - ', TRIM(g.NOME))", texto: ['x.DESCRICAO', 'g.NOME'] },
		empresas: { de: `${PRI()}.empresas x`, cod: 'x.FILIAL', aux: '0', nome: NOME_EMPRESA('x'), detalhe: 'TRIM(x.CNPJ)', texto: ['x.NOME_FANTASIA', 'x.NOME_REDUZ'] },
	};
};
const fonte = (lista) => FONTES()[lista];
const selecao = (f) => `SELECT ${f.cod} AS codigo, ${f.aux} AS aux, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}`;

/** Nomes dos itens de uma lista: Map "codigo/aux" → { nome, detalhe }. */
async function nomes(lista, itens, t = null) {
	const f = fonte(lista);
	if (!itens.length || !f) return new Map();
	const linhas = await b.consultar(`${selecao(f)} WHERE ${f.cod} IN (:cods)`, { cods: [...new Set(itens.map((x) => x.codigo))] }, t);
	return new Map(linhas.map((l) => [`${Number(l.codigo)}/${Number(l.aux) || 0}`, { nome: l.nome || '', detalhe: l.detalhe || '' }]));
}

/** Busca da tela para incluir itens numa lista: texto (palavras no nome; número também no código), paginada. */
async function buscar(lista, q = {}, filiais = null) {
	const f = fonte(lista);
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = ['1 = 1'];
	// Só as empresas liberadas ao usuário podem entrar na lista da regra
	if (lista === 'empresas' && filiais) where.push(filiais.length ? `x.FILIAL IN (${filiais.map(Number).filter(Number.isInteger).join(',')})` : '1 = 0');
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const porTexto = f.texto.map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); porTexto.push(`${f.cod} = :n${i}`); }
		where.push(`(${porTexto.join(' OR ')})`);
	});
	const limit = Math.min(Number(q.limit) || 20, 100);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${f.de} WHERE ${where.join(' AND ')}`, repl);
	const data = await b.consultar(`${selecao(f)} WHERE ${where.join(' AND ')} ORDER BY ${f.nome}, ${f.cod} LIMIT ${limit} OFFSET ${offset}`, repl);
	return { total: Number(tot.n), data: data.map((l) => ({ codigo: Number(l.codigo), aux: Number(l.aux) || 0, nome: l.nome || '', detalhe: l.detalhe || '' })) };
}

/** Empresas para o filtro avançado (só as liberadas ao usuário): [{ valor, texto }]. */
async function opcoesEmpresas(filiais = null) {
	if (filiais && !filiais.length) return [];
	const so = filiais ? `WHERE x.FILIAL IN (${filiais.map(Number).filter(Number.isInteger).join(',')})` : '';
	const linhas = await b.consultar(`SELECT FILIAL AS codigo, ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x ${so} ORDER BY FILIAL`);
	return linhas.map((l) => ({ valor: String(l.codigo), texto: `${l.codigo} - ${l.nome || ''}` }));
}

/** Regra gravada: colunas de regras_desconto + itens + empresas (para conferir conflito e para o log). null se não existe. */
async function bruta(id, t = null, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT * FROM ${PUB()}.regras_desconto WHERE ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	if (!c) return null;
	const itens = await b.consultar(`SELECT COD_ITEM AS codigo, AUX AS aux FROM ${PUB()}.itens_regra_desconto WHERE REGRA_DESCONTO_ID = :id AND TIPO = 'P' ORDER BY AUX, COD_ITEM`, { id: c.ID }, t);
	const empresas = await b.consultar(`SELECT EMPRESA_ID AS codigo FROM ${PUB()}.empresas_regra_desconto WHERE REGRA_DESCONTO_ID = :id ORDER BY EMPRESA_ID`, { id: c.ID }, t);
	return {
		colunas: c, itens: itens.map((x) => ({ codigo: Number(x.codigo), aux: Number(x.aux) || 0 })),
		empresas: [...new Set(empresas.map((e) => Number(e.codigo)))],
	};
}

/** A regra é vista pelo usuário? (de todas as empresas, ou específica com alguma empresa liberada) */
function visivel(g, filiais) {
	if (!g) return false;
	if (filiais === null || filiais === undefined || g.colunas.APLICACAO_EMPRESA !== 'ESPECIFICO') return true;
	return separarEmpresas(g.empresas, filiais).liberadas.length > 0;
}

/**
 * Regra completa no formato da tela (o mesmo que o POST/PUT recebe), com o nome de cada item. Com `filiais`, a regra
 * específica sem empresa liberada volta null (404) e as empresas não liberadas saem da lista (só a quantidade, em
 * empresas.ocultas).
 */
async function ler(id, t = null, { filiais = null } = {}) {
	const g = await bruta(id, t);
	if (!g || !visivel(g, filiais)) return null;
	const empresasDaRegra = separarEmpresas(g.empresas, filiais);
	const c = g.colunas;
	const lista = regras.LISTAS[c.SUBAPLICACAO_PRODUTO] ? c.SUBAPLICACAO_PRODUTO : 'P';
	const comNome = (mapa, x) => {
		const n = mapa.get(`${x.codigo}/${x.aux || 0}`) || mapa.get(`${x.codigo}/0`);
		return { codigo: x.codigo, aux: x.aux || 0, nome: n ? n.nome : '(não encontrado)', detalhe: n ? n.detalhe : '' };
	};
	const especifica = c.APLICACAO_PRODUTO === 'E';
	const mapaItens = especifica ? await nomes(lista, g.itens, t) : new Map();
	const mapaEmpresas = await nomes('empresas', empresasDaRegra.liberadas.map((codigo) => ({ codigo })), t);
	const tipos = String(c.TIPO_PRODUTO || '').padEnd(10, 'N');
	const condicional = {
		grupo: Number(c.GRUPO_ID) || 0, subgrupo: Number(c.SUBGRUPO_ID) || 0, marca: Number(c.MARCA_ID) || 0, classificacao_fiscal: Number(c.CLASSIFICACAO_FISCAL_ID) || 0,
		fornecedor: Number(c.FORNECEDOR_ID) || 0, tipos: regras.TIPOS_PRODUTO.map((_, i) => tipos[i] === 'S'),
	};
	if (c.APLICACAO_PRODUTO === 'C') {
		const [n] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${PUB()}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT TRIM(DESCRICAO) FROM ${PUB()}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT TRIM(NCM) FROM ${PUB()}.class_fiscal WHERE CODIGO = :c) AS classificacao_fiscal,
			(SELECT COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) FROM ${PUB()}.cad_forn WHERE CODIGO = :f) AS fornecedor`,
		{ g: condicional.grupo, s: condicional.subgrupo, m: condicional.marca, c: condicional.classificacao_fiscal, f: condicional.fornecedor }, t);
		condicional.nomes = n;
	}
	const tx = textos(c);
	return {
		codigo: Number(c.ID), descricao: c.DESCRICAO, prioridade: regras.prioridade(c),
		tipo_desconto: c.TIPO_DESCONTO, valor_desconto: b.r2(c.VALOR_DESCONTO), tipo_quantidade: c.TIPO_QUANTIDADE_PRODUTOS, quantidade: Number(c.QUANTIDADE_PRODUTOS) || 0,
		aplicar_produtos: c.APLICAR_PRODUTOS === 'ULTIMO' ? 'ULTIMO' : 'TODOS', validade: c.VALIDADE_DESCONTO === 'DEFINIDA' ? 'DEFINIDA' : 'INDEFINIDA',
		data_validade: c.VALIDADE_DESCONTO === 'DEFINIDA' ? dataIso(c.DATA_VALIDADE_DESCONTO) : '',
		produtos: { tipo: c.APLICACAO_PRODUTO, lista, itens: especifica ? g.itens.map((x) => comNome(mapaItens, x)) : [], condicional },
		empresas: c.APLICACAO_EMPRESA === 'ESPECIFICO'
			? { tipo: 'ESPECIFICO', itens: empresasDaRegra.liberadas.map((codigo) => comNome(mapaEmpresas, { codigo })), ocultas: empresasDaRegra.ocultas.length }
			: { tipo: 'GERAL', itens: [], ocultas: 0 },
		texto_desconto: tx.desconto, texto_quantidade: tx.quantidade, texto_aplicar: tx.aplicar, situacao_validade: tx.validade,
	};
}

module.exports = { LIMITE_LISTA, condicoes, condicaoFiliais, separarEmpresas, visivel, listar, nomes, buscar, fonte, bruta, ler, textos, opcoesEmpresas };
