const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const fontesComissao = require('../regra_comissao/consulta');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras das exceções de bloqueio de vendas: listagem com o resumo de cada dimensão, a exceção completa (com o nome
 * de cada item das listas), os nomes dos itens, a busca das listas e onde a exceção ficou gravada. As listas são as
 * mesmas das Regras de comissão (regra_comissao/consulta.js, fonte()); só a de pedidos é desta tela.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PRI = () => b.PRI();
const PUB = () => b.PUB();
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const codigoDoErro = (e) => e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);

function condicoes(q) {
	const where = ['r.CODIGO <> 0'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`r.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.situacao === 'S' || q.situacao === 'N') { where.push('r.ATIVO = :situacao'); repl.situacao = q.situacao; }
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
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, r.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, r.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return cat.ORDEM_DESKTOP;
}

const moeda = (v) => `R$ ${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dataIso = (v) => {
	const t = regras.comparavel(v);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : '';
};
const dataBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

/** Validade e faixa de valores em texto curto (o cálculo do desktop olha os valores, não a marcação). */
function textoCondicoes(l) {
	const partes = [];
	const ini = dataIso(l.DATA_INICIAL);
	const fim = dataIso(l.DATA_FINAL);
	if (ini && fim) partes.push(`De ${dataBr(ini)} a ${dataBr(fim)}`);
	else if (ini) partes.push(`A partir de ${dataBr(ini)}`);
	else if (fim) partes.push(`Até ${dataBr(fim)}`);
	const vi = Number(l.VALOR_INICIAL) || 0;
	const vf = Number(l.VALOR_FINAL) || 0;
	if (vi && vf) partes.push(`Vendas de ${moeda(vi)} a ${moeda(vf)}`);
	else if (vi) partes.push(`Vendas a partir de ${moeda(vi)}`);
	else if (vf) partes.push(`Vendas até ${moeda(vf)}`);
	return partes;
}
const etapasDe = (l) => regras.ETAPAS.filter((e) => l[e.coluna] === 'S');

/** Resumo de uma dimensão para a grid: { tipo, texto } — "Geral", "Condicional" ou "3 em clientes". */
function resumoDimensao(dim, l, qtd) {
	const tipo = l[dim.coluna];
	if (tipo !== 'E') return { tipo, texto: regras.APLICACOES[tipo] || tipo };
	const lista = dim.listas[dim.sub ? l[dim.sub] : ''] || Object.values(dim.listas)[0];
	return { tipo, texto: `${qtd || 0} em ${lista.rotulo.toLowerCase()}` };
}

/** Listagem: { total, data }. */
async function listar(q, { extras = [] } = {}) {
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PRI()}.regras_liberacao r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.*, ${cat.PRIORIDADE} AS prioridade ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PRI()}.regras_liberacao r WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const codigos = linhas.map((l) => Number(l.CODIGO));
	const contagens = codigos.length ? await b.consultar(`SELECT REGRA AS regra, TIPO AS tipo, COUNT(*) AS qtd FROM ${PRI()}.itens_regra_liberacao
		WHERE REGRA IN (:codigos) GROUP BY REGRA, TIPO`, { codigos }) : [];
	const qtd = new Map(contagens.map((c) => [`${c.regra}/${c.tipo}`, Number(c.qtd)]));
	const data = linhas.map((l) => {
		const resumo = Object.fromEntries(regras.DIMENSOES.map((d) => [d.chave, resumoDimensao(d, l, qtd.get(`${l.CODIGO}/${d.item}`))]));
		const outras = regras.DIMENSOES.filter((d) => !['clientes', 'produtos', 'servicos'].includes(d.chave) && l[d.coluna] !== 'G')
			.map((d) => `${d.rotulo}: ${resumo[d.chave].texto}`);
		const etapas = etapasDe(l);
		return {
			codigo: Number(l.CODIGO), descricao: l.DESCRICAO, ativo: l.ATIVO === 'N' ? 'N' : 'S', prioridade: Number(l.prioridade),
			etapas: { todas: etapas.length === regras.ETAPAS.length, itens: etapas.map((e) => e.rotulo), curtos: etapas.map((e) => e.curto) },
			clientes: resumo.clientes, produtos: resumo.produtos, servicos: resumo.servicos, outras, condicoes: textoCondicoes(l),
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

/* Pedidos de venda (cad_orca) com o cliente; as outras listas vêm das Regras de comissão. */
const FONTE_PEDIDOS = () => ({
	de: `${PRI()}.cad_orca x LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = x.CLIENTE`, cod: 'x.CODIGO', aux: '0',
	nome: "COALESCE(NULLIF(TRIM(c.NOME), ''), CONCAT('Cliente ', x.CLIENTE))", detalhe: "CONCAT_WS(' · ', DATE_FORMAT(x.DATA_CADASTRO, '%d/%m/%Y'), NULLIF(TRIM(x.SITUACAO), ''))",
	texto: ['c.NOME', 'c.APELIDO'],
});
const fonte = (dimensao, lista) => (dimensao === 'pedidos' ? FONTE_PEDIDOS() : fontesComissao.fonte(dimensao, lista));
const selecao = (f) => `SELECT ${f.cod} AS codigo, ${f.aux} AS aux, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}`;

/** Nomes dos itens de uma lista: Map "codigo/aux" → { nome, detalhe }. */
async function nomes(dimensao, lista, itens, t = null) {
	const f = fonte(dimensao, lista);
	if (!itens.length || !f) return new Map();
	const linhas = await b.consultar(`${selecao(f)} WHERE ${f.cod} IN (:cods)`, { cods: [...new Set(itens.map((x) => x.codigo))] }, t);
	return new Map(linhas.map((l) => [`${Number(l.codigo)}/${Number(l.aux) || 0}`, { nome: l.nome || '', detalhe: l.detalhe || '' }]));
}

/** Busca da tela para incluir itens numa lista: texto (palavras no nome; número também no código), paginada. */
async function buscar(dimensao, lista, q = {}) {
	if (!regras.DIMENSAO[dimensao]) throw regras.erro(422, 'Lista inválida.');
	const f = fonte(dimensao, lista);
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = f.texto.map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`${f.cod} = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const limit = Math.min(Number(q.limit) || 20, 100);
	const offset = Math.max(Number(q.offset) || 0, 0);
	// Pedidos: os mais recentes primeiro; as outras listas por nome
	const ordenar = dimensao === 'pedidos' ? `${f.cod} DESC` : `${f.nome}, ${f.cod}`;
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${f.de} WHERE ${where.join(' AND ')}`, repl);
	const data = await b.consultar(`${selecao(f)} WHERE ${where.join(' AND ')} ORDER BY ${ordenar} LIMIT ${limit} OFFSET ${offset}`, repl);
	return { total: Number(tot.n), data: data.map((l) => ({ codigo: Number(l.codigo), aux: Number(l.aux) || 0, nome: l.nome || '', detalhe: l.detalhe || '' })) };
}

/** Exceção gravada: colunas + itens (para conferir conflito). null se não existe. */
async function bruta(codigo, t = null, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT * FROM ${PRI()}.regras_liberacao WHERE CODIGO = :codigo AND CODIGO <> 0 ${travar ? 'FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, t);
	if (!c) return null;
	const itens = await b.consultar(`SELECT TIPO AS tipo, COD_ITEM AS codigo, AUX AS aux FROM ${PRI()}.itens_regra_liberacao WHERE REGRA = :codigo ORDER BY TIPO, AUX, COD_ITEM`, { codigo: c.CODIGO }, t);
	return { colunas: c, itens: itens.map((x) => ({ tipo: x.tipo, codigo: Number(x.codigo), aux: Number(x.aux) || 0 })) };
}

/** Exceção completa no formato da tela (o mesmo que o POST/PUT recebe), com o nome de cada item. */
async function ler(codigo, t = null) {
	const g = await bruta(codigo, t);
	if (!g) return null;
	const c = g.colunas;
	const aplicacao = {};
	for (const d of regras.DIMENSOES) {
		const lista = d.sub ? c[d.sub] : '';
		const proprios = g.itens.filter((x) => x.tipo === d.item);
		const mapa = c[d.coluna] === 'E' ? await nomes(d.chave, lista, proprios, t) : new Map();
		aplicacao[d.chave] = {
			tipo: c[d.coluna], lista,
			itens: c[d.coluna] === 'E' ? proprios.map((x) => {
				const n = mapa.get(`${x.codigo}/${x.aux}`) || mapa.get(`${x.codigo}/0`);
				return { codigo: x.codigo, aux: x.aux, nome: n ? n.nome : '(não encontrado)', detalhe: n ? n.detalhe : '' };
			}) : [],
		};
	}
	aplicacao.clientes.condicional = { dominio: c.DOMINIO, pessoa: c.PESSOA, consumidor_final: c.CONSUM_FINAL, atividade: c.ATIV_EMPR };
	const tipos = String(c.TIPO_PROD || '').padEnd(10, 'N');
	aplicacao.produtos.condicional = {
		grupo: Number(c.GRUPO) || 0, subgrupo: Number(c.SUBGRUPO) || 0, marca: Number(c.MARCA) || 0, classificacao_fiscal: Number(c.CLASS_FISCAL) || 0,
		fornecedor: Number(c.FORNECEDOR) || 0, tipos: regras.OPCOES.tipos_produto.map((_, i) => tipos[i] === 'S'),
	};
	if (c.APLIC_PROD === 'C') {
		const [n] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${PUB()}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT TRIM(DESCRICAO) FROM ${PUB()}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT TRIM(NCM) FROM ${PUB()}.class_fiscal WHERE CODIGO = :c) AS classificacao_fiscal,
			(SELECT COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) FROM ${PUB()}.cad_forn WHERE CODIGO = :f) AS fornecedor`,
		{ g: c.GRUPO, s: c.SUBGRUPO, m: c.MARCA, c: c.CLASS_FISCAL, f: c.FORNECEDOR }, t);
		aplicacao.produtos.condicional.nomes = n;
	}
	const ini = dataIso(c.DATA_INICIAL);
	const fim = dataIso(c.DATA_FINAL);
	return {
		codigo: Number(c.CODIGO), descricao: c.DESCRICAO, ativo: c.ATIVO === 'N' ? 'N' : 'S', prioridade: regras.prioridade(c), aplicacao,
		etapas: Object.fromEntries(regras.ETAPAS.map((e) => [e.chave, c[e.coluna] === 'S' ? 'S' : 'N'])),
		condicoes: {
			data: c.DATA === 'S' || ini || fim ? 'S' : 'N', data_inicial: ini, data_final: fim,
			valor: c.VALOR === 'S' || Number(c.VALOR_INICIAL) || Number(c.VALOR_FINAL) ? 'S' : 'N', valor_inicial: b.r2(c.VALOR_INICIAL), valor_final: b.r2(c.VALOR_FINAL),
		},
		texto_etapas: etapasDe(c).map((e) => e.rotulo), texto_condicoes: textoCondicoes(c),
	};
}

/* Onde a exceção fica gravada: o orçamento/pedido e a nota que ela liberou (REGRA_LIBER). */
const USOS = () => [
	{ nome: 'orçamento(s)/pedido(s)', tabela: `${PRI()}.cad_orca` },
	{ nome: 'nota(s) fiscal(is)', tabela: `${PRI()}.cad_nf` },
	{ nome: 'espelho(s) de nota', tabela: `${PRI()}.cad_nf_espelho` },
];

/** Usos de cada exceção: Map código → ['155 orçamento(s)/pedido(s)', ...]. Tabela que o cliente não tem é ignorada. */
async function usos(codigos, t = null) {
	const porCodigo = new Map();
	for (const uso of USOS()) {
		try {
			const linhas = await b.consultar(`SELECT REGRA_LIBER AS codigo, COUNT(*) AS qtd FROM ${uso.tabela} WHERE REGRA_LIBER IN (:codigos) GROUP BY REGRA_LIBER`, { codigos }, t);
			for (const l of linhas) {
				const lista = porCodigo.get(Number(l.codigo)) || [];
				lista.push(`${Number(l.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
				porCodigo.set(Number(l.codigo), lista);
			}
		} catch (e) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(e))) throw e;
		}
	}
	return porCodigo;
}

module.exports = { LIMITE_LISTA, condicoes, listar, nomes, buscar, fonte, bruta, ler, textoCondicoes, usos };
