const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras das metas de vendas: listagem com o total das metas e o período, a meta completa (vendedores,
 * departamentos e transações com os nomes), a busca de cada lista e as metas que se sobrepõem a um período.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PRI = () => b.PRI();
const PUB = () => b.PUB();
const NOME_EMPRESA = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_REDUZ), ''), TRIM(${a}.NOME_FANTASIA))`;

function condicoes(q) {
	const where = ['m.ID_META <> 0'];
	const repl = {};
	// Como no desktop: a busca procura na descrição, na empresa, nas transações e nos vendedores da meta
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`m.DESCRICAO LIKE :t${i}`, `e.RAZAO_SOCIAL LIKE :t${i}`, `e.NOME_REDUZ LIKE :t${i}`,
			`EXISTS (SELECT 1 FROM ${PRI()}.metas_vendedor mv JOIN ${PUB()}.cad_vend v ON v.CODIGO = mv.LIG_ID_VENDEDOR WHERE mv.LIG_ID_META = m.ID_META AND (v.NOME LIKE :t${i} OR v.APELIDO LIKE :t${i}))`,
			`EXISTS (SELECT 1 FROM ${PRI()}.metas_transacao mt JOIN ${PRI()}.transacoes t ON t.CODIGO = mt.LIG_ID_TRANSACAO AND t.FILIAL = mt.FILIAL_TRANSACAO WHERE mt.LIG_ID_META = m.ID_META AND t.NOME LIKE :t${i})`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`m.ID_META = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.situacao === 'S' || q.situacao === 'N') { where.push('m.ATIVO = :situacao'); repl.situacao = q.situacao; }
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
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, m.ID_META ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, m.ID_META ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return cat.ORDEM_PADRAO;
}

const dataBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Período: { inicial, final, texto, situacao: 'A' atual | 'F' futuro | 'E' encerrado }. */
function periodo(c) {
	const inicial = regras.dataIso(c.DATA_INICIAL);
	const final = regras.dataIso(c.DATA_FINAL);
	const h = hoje();
	return { inicial, final, texto: `${dataBr(inicial)} a ${dataBr(final)}`, situacao: final < h ? 'E' : inicial > h ? 'F' : 'A' };
}
const calculo = (c) => ({ impostos: c.CONSIDERAR_IMPOSTOS !== 'N', devolucoes: c.CONSIDERAR_DEVOLUCOES !== 'N', fretes: c.CONSIDERAR_FRETES === 'S' });
const textoEmpresa = (filial, nome) => (Number(filial) ? `${filial} - ${nome || '(não encontrada)'}` : 'Todas');

/** Listagem: { total, data }. */
async function listar(q, { extras = [] } = {}) {
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const de = `${PRI()}.metas m LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = m.LIG_ID_FILIAL`;
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${de} WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT m.*, ${NOME_EMPRESA('e')} AS nome_empresa, ${cat.TOTAL_VENDEDORES()} AS total_vendedores, ${cat.TOTAL_DEPARTAMENTOS()} AS total_departamentos,
			${cat.QTD('metas_vendedor')} AS qtd_vendedores, ${cat.QTD('metas_departamento')} AS qtd_departamentos, ${cat.QTD('metas_transacao')} AS qtd_transacoes
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${de} WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return {
		total,
		data: linhas.map((l) => ({
			codigo: Number(l.ID_META), descricao: l.DESCRICAO, ativo: l.ATIVO === 'N' ? 'N' : 'S', filial: Number(l.LIG_ID_FILIAL) || 0,
			texto_empresa: textoEmpresa(l.LIG_ID_FILIAL, l.nome_empresa), periodo: periodo(l), calculo: calculo(l),
			metas: {
				vendedores: Number(l.qtd_vendedores) || 0, total_vendedores: b.r2(l.total_vendedores),
				departamentos: Number(l.qtd_departamentos) || 0, total_departamentos: b.r2(l.total_departamentos), transacoes: Number(l.qtd_transacoes) || 0,
			},
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		})),
	};
}

/* De onde vêm os itens de cada lista: `de` (apelido "x"), `cod`/`aux` gravados, `nome`/`detalhe` e onde a busca procura. */
const FONTES = () => ({
	vendedores: {
		de: `${PUB()}.cad_vend x`, cod: 'x.CODIGO', aux: '0', nome: 'TRIM(x.NOME)', detalhe: "NULLIF(TRIM(x.APELIDO), '')", texto: ['x.NOME', 'x.APELIDO'],
		onde: "COALESCE(x.ATIVO, 'S') <> 'N'",
	},
	departamentos: { de: `${PRI()}.departamento x`, cod: 'x.ID', aux: '0', nome: 'TRIM(x.DESCRICAO)', detalhe: 'NULL', texto: ['x.DESCRICAO'], onde: "COALESCE(x.ATIVO, 'S') <> 'N'" },
	transacoes: {
		de: `${PRI()}.transacoes x LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = x.FILIAL`, cod: 'x.CODIGO', aux: 'x.FILIAL', nome: 'TRIM(x.NOME)',
		detalhe: `CONCAT('Empresa ', x.FILIAL, ' - ', ${NOME_EMPRESA('e')})`, texto: ['x.NOME', 'x.NATUREZA'],
	},
});
const selecao = (f) => `SELECT ${f.cod} AS codigo, ${f.aux} AS aux, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}`;

/** Nomes dos itens de uma lista: Map "codigo/aux" → { nome, detalhe } (sem o filtro de ativos: o item gravado pode estar inativo). */
async function nomes(lista, itens, t = null) {
	const f = FONTES()[lista];
	if (!itens.length || !f) return new Map();
	const linhas = await b.consultar(`${selecao(f)} WHERE ${f.cod} IN (:cods)`, { cods: [...new Set(itens.map((x) => x.codigo))] }, t);
	return new Map(linhas.map((l) => [`${Number(l.codigo)}/${Number(l.aux) || 0}`, { nome: l.nome || '', detalhe: l.detalhe || '' }]));
}

/** Busca da tela (vendedores e departamentos ativos; transações de uma empresa com ?filial=), paginada. */
async function buscar(lista, q = {}) {
	const f = FONTES()[lista];
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = [f.onde || '1 = 1'];
	const repl = {};
	if (lista === 'transacoes' && regras.inteiro(q.filial)) { where.push('x.FILIAL = :filial'); repl.filial = regras.inteiro(q.filial); }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = f.texto.map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`${f.cod} = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const limit = Math.min(Number(q.limit) || 20, 100);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${f.de} WHERE ${where.join(' AND ')}`, repl);
	const data = await b.consultar(`${selecao(f)} WHERE ${where.join(' AND ')} ORDER BY ${f.nome}, ${f.cod} LIMIT ${limit} OFFSET ${offset}`, repl);
	return { total: Number(tot.n), data: data.map((l) => ({ codigo: Number(l.codigo), aux: Number(l.aux) || 0, nome: l.nome || '', detalhe: l.detalhe || '' })) };
}

/** Empresas ativas para a tela e o filtro avançado: [{ valor, texto }]. */
async function opcoesEmpresas() {
	const linhas = await b.consultar(`SELECT FILIAL AS codigo, ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.SITUACAO = 'A' ORDER BY FILIAL`);
	return linhas.map((l) => ({ valor: String(l.codigo), texto: `${l.codigo} - ${l.nome || ''}` }));
}

/** Meta gravada (linha de metas). null se não existe. */
async function bruta(id, t = null, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT * FROM ${PRI()}.metas WHERE ID_META = :id AND ID_META <> 0 ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return c || null;
}

/** Meta completa no formato da tela (o mesmo que o POST/PUT recebe), com os nomes. */
async function ler(id, t = null) {
	const c = await bruta(id, t);
	if (!c) return null;
	const codigo = Number(c.ID_META);
	const vend = await b.consultar(`SELECT LIG_ID_VENDEDOR AS codigo, VALOR_META AS valor FROM ${PRI()}.metas_vendedor WHERE LIG_ID_META = :codigo ORDER BY ID`, { codigo }, t);
	const dep = await b.consultar(`SELECT LIG_ID_DEPARTAMENTO AS codigo, VALOR_META AS valor FROM ${PRI()}.metas_departamento WHERE LIG_ID_META = :codigo ORDER BY ID`, { codigo }, t);
	const tra = await b.consultar(`SELECT LIG_ID_TRANSACAO AS codigo, FILIAL_TRANSACAO AS filial FROM ${PRI()}.metas_transacao WHERE LIG_ID_META = :codigo ORDER BY ID`, { codigo }, t);
	const comNomes = async (lista, itens, comAux = false) => {
		const mapa = await nomes(lista, itens.map((x) => ({ codigo: Number(x.codigo), aux: comAux ? Number(x.filial) : 0 })), t);
		return itens.map((x) => {
			const k = `${Number(x.codigo)}/${comAux ? Number(x.filial) || 0 : 0}`;
			const n = mapa.get(k);
			const item = { codigo: Number(x.codigo), nome: n ? n.nome : '(não encontrado)', detalhe: n ? n.detalhe : '' };
			return comAux ? { ...item, filial: Number(x.filial) || 0 } : { ...item, valor: b.r2(x.valor) };
		});
	};
	const [emp] = Number(c.LIG_ID_FILIAL) ? await b.consultar(`SELECT ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.FILIAL = :f`, { f: c.LIG_ID_FILIAL }, t) : [];
	const vendedores = await comNomes('vendedores', vend);
	const departamentos = await comNomes('departamentos', dep);
	const p = periodo(c);
	const k = calculo(c);
	const dataCadastro = regras.dataIso(c.DATA_CADASTRO);
	return {
		codigo, descricao: c.DESCRICAO, ativo: c.ATIVO === 'N' ? 'N' : 'S', data_inicial: p.inicial, data_final: p.final, filial: Number(c.LIG_ID_FILIAL) || 0,
		considerar_impostos: k.impostos ? 'S' : 'N', considerar_devolucoes: k.devolucoes ? 'S' : 'N', considerar_fretes: k.fretes ? 'S' : 'N',
		vendedores, departamentos, transacoes: await comNomes('transacoes', tra, true),
		data_cadastro: dataCadastro > '1900' ? dataCadastro : '', periodo: p, texto_empresa: textoEmpresa(c.LIG_ID_FILIAL, emp && emp.nome),
		total_vendedores: b.r2(vendedores.reduce((s, x) => s + x.valor, 0)), total_departamentos: b.r2(departamentos.reduce((s, x) => s + x.valor, 0)),
	};
}

/** Metas que se sobrepõem ao período (mesma empresa ou de todas), sem a própria. */
async function sobrepostas(colunas, id, t = null) {
	const linhas = await b.consultar(`SELECT ID_META, DESCRICAO, LIG_ID_FILIAL, DATA_INICIAL, DATA_FINAL FROM ${PRI()}.metas
		WHERE ID_META <> :id AND ID_META <> 0 AND DATA_INICIAL <= :fim AND DATA_FINAL >= :ini AND (:filial = 0 OR LIG_ID_FILIAL IN (0, :filial))`,
	{ id: Number(id) || 0, ini: colunas.DATA_INICIAL, fim: colunas.DATA_FINAL, filial: colunas.LIG_ID_FILIAL }, t);
	return linhas.filter((l) => regras.sobrepoe(colunas, l));
}

module.exports = { LIMITE_LISTA, condicoes, listar, nomes, buscar, opcoesEmpresas, bruta, ler, sobrepostas, periodo };
