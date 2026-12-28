const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');
const rf = require('../regras_filiais');

/*
 * Leituras das regras de Cofins, PIS/Pasep e CSLL: estrutura do banco, listagem com o resumo de cada parte, a regra
 * completa (com o nome de cada item das listas), as buscas das listas da tela e onde a regra está gravada (para não
 * excluir regra em uso). Estrutura (116 bancos): 44 não têm TOTALIZA_EM_CSLL, alguns não têm as colunas de base do
 * PIS/Cofins (IPI, II, outras despesas, ICMS ST, somar no total) e 5 não têm itens_regra_cofins_uf.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const codigoDoErro = (e) => e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);
const semCrase = (banco) => String(banco).replace(/`/g, '');
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;

// Colunas que nem todo banco tem, com o valor que o desktop usa quando ela não existe (padrão da coluna)
const OPCIONAIS = {
	INCIDENCIA_IPI_PIS: 'S', INCIDENCIA_IPI_COFINS: 'S', INCIDENCIA_II_PIS: 'S', INCIDENCIA_II_COFINS: 'S', INCIDENCIA_OUTRAS_PIS: 'S',
	INCIDENCIA_OUTRAS_COFINS: 'S', SOMAR_PIS_TOTAL_NOTA_FISCAL: 'N', SOMAR_COFINS_TOTAL_NOTA_FISCAL: 'N', SUBTRAIR_ICMSST_BASE_PIS: 'N',
	SUBTRAIR_ICMSST_BASE_COFINS: 'N', TOTALIZA_EM_CSLL: 'N', INCIDENCIA_PIS: 0, INCIDENCIA_COFINS: 0,
};

const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
async function lerEstrutura(tr) {
	const linhas = await b.consultar(`SELECT TABLE_NAME AS tabela, COLUMN_NAME AS coluna FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :pub AND TABLE_NAME IN ('regras_cofins', 'itens_regra_cofins_uf')`, { pub: semCrase(PUB()) }, tr);
	const colunas = new Set(linhas.filter((l) => l.tabela === 'regras_cofins').map((l) => l.coluna));
	if (!colunas.size) throw regras.erro(422, 'Este banco ainda não tem as regras de Cofins, PIS/Pasep e CSLL. Atualize o MaestriaTech desktop e abra a tela de novo.');
	return { colunas, uf: linhas.some((l) => l.tabela === 'itens_regra_cofins_uf'), ausentes: Object.keys(OPCIONAIS).filter((c) => !colunas.has(c)) };
}
/** Estrutura do banco (lida uma vez por empresa): { colunas: Set, uf: tem itens_regra_cofins_uf, ausentes: colunas opcionais que faltam }. */
function estrutura(tr = null) {
	const cache = cacheEstrutura();
	if (!cache.promessa) cache.promessa = lerEstrutura(tr).catch((e) => { cache.promessa = null; throw e; });
	return cache.promessa;
}

function condicoes(q) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = [`r.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.CODIGO = :n${i}`); }
		// Dois dígitos também buscam o CST do PIS ou da Cofins ("01", "50")
		if (/^\d{2}$/.test(p)) { repl[`c${i}`] = p; ou.push(`r.CST_PIS = :c${i}`, `r.CST_COFINS = :c${i}`); }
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
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, r.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, r.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do cálculo */ }
	return cat.ORDEM_DESKTOP;
}

const num = (v, casas = 2) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const NOME_EMPRESA = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_REDUZ), ''), TRIM(${a}.NOME_FANTASIA))`;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const rotuloLista = (mapa, chave, padrao) => (mapa[chave] || mapa[padrao]).rotulo.toLowerCase();

/** Textos da regra usados na grid, na prévia, na exportação e no log. */
function textos(c, { ufs = ['*'], qtd = {} } = {}) {
	const operacao = c.TIPO_TRANS === '*' ? 'Qualquer transação' : t.TRANSACOES[c.TIPO_TRANS] || c.TIPO_TRANS;
	const contribuicao = (aliq, cst) => ({ texto: `${num(aliq)}%`, cst: String(cst || ''), nome_cst: t.NOME_CST[String(cst || '')] || '' });
	const produtos = c.APLIC_PROD === 'E'
		? { tipo: 'E', texto: `${qtd.prod || 0} em ${rotuloLista(t.LISTAS_PRODUTO, c.SUBAPLIC_PROD, 'P')}` }
		: { tipo: c.APLIC_PROD, texto: { C: 'Condicional', G: 'Todos', N: 'Não aplicável' }[c.APLIC_PROD] || 'Todos' };
	const servicos = c.APLIC_SERV === 'E'
		? { tipo: 'E', texto: `${qtd.serv || 0} em ${rotuloLista(t.LISTAS_SERVICO, c.SUBAPLIC_SERV, 'S')}` }
		: { tipo: c.APLIC_SERV, texto: c.APLIC_SERV === 'G' ? 'Todos' : 'Não aplicável' };
	const especificaOuNao = (tipo, n, um, varios) => ({ tipo, texto: tipo === 'E' ? plural(n || 0, um, varios) : tipo === 'N' ? 'Não aplicável' : 'Todas' });
	const pessoaEmit = [c.ORIGEM !== '*' && t.LOCAIS[c.ORIGEM], c.REGIME_EMIT !== '*' && t.REGIMES[c.REGIME_EMIT], c.ATIV_EMIT !== '*' && t.ATIVIDADES[c.ATIV_EMIT]];
	const pessoaDest = [
		c.DESTINO !== '*' && t.LOCAIS[c.DESTINO], c.PESSOA_DEST !== '*' && `pessoa ${t.PESSOAS[c.PESSOA_DEST].toLowerCase()}`,
		c.CONSUM_FINAL !== '*' && (c.CONSUM_FINAL === 'S' ? 'consumidor final' : 'não consumidor final'),
		c.SUFR_DEST !== '*' && (c.SUFR_DEST === 'S' ? 'com SUFRAMA' : 'sem SUFRAMA'), c.ATIV_DEST !== '*' && t.ATIVIDADES[c.ATIV_DEST],
		c.REGIME_TRIBUT !== '*' && t.REGIMES[c.REGIME_TRIBUT],
	];
	return {
		operacao, pis: contribuicao(c.ALIQ_PIS, c.CST_PIS), cofins: contribuicao(c.ALIQ_COFINS, c.CST_COFINS), csll: `${num(c.ALIQ_CSLL)}%`,
		produtos, servicos,
		cfop: especificaOuNao(c.APLIC_CFOP, qtd.cfop, 'regra de CFOP', 'regras de CFOP'),
		transacoes: especificaOuNao(c.APLIC_TRANS, qtd.trans, 'transação', 'transações'),
		destino: { tipo: ufs.includes('*') ? 'G' : 'E', texto: ufs.includes('*') ? 'Todas as UFs' : ufs.join(', ') },
		emitente: pessoaEmit.filter(Boolean).join(', ') || 'Indiferente',
		destinatario: pessoaDest.filter(Boolean).join(', ') || 'Indiferente',
	};
}

/** Listagem: { total, data }. */
async function listar(q, { extras = [] } = {}) {
	const e = await estrutura();
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PUB()}.regras_cofins r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.CODIGO, r.DESCRICAO, r.TIPO_TRANS, r.ORIGEM, r.REGIME_EMIT, r.ATIV_EMIT, r.DESTINO, r.PESSOA_DEST, r.CONSUM_FINAL,
			r.SUFR_DEST, r.ATIV_DEST, r.REGIME_TRIBUT, r.APLIC_PROD, r.SUBAPLIC_PROD, r.APLIC_SERV, r.SUBAPLIC_SERV, r.APLIC_CFOP, r.APLIC_TRANS,
			r.ALIQ_PIS, r.CST_PIS, r.ALIQ_COFINS, r.CST_COFINS, r.ALIQ_CSLL, ${cat.PRIORIDADE} AS prioridade
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PUB()}.regras_cofins r
		WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const codigos = linhas.map((l) => Number(l.CODIGO));
	const qtds = codigos.length ? await b.consultar(`SELECT REGRA AS regra, PROD_SERV AS tipo, COUNT(*) AS qtd FROM ${PUB()}.itens_regra_cofins WHERE REGRA IN (:codigos) GROUP BY REGRA, PROD_SERV`, { codigos }) : [];
	const ufs = codigos.length && e.uf ? await b.consultar(`SELECT REGRA_COFINS_ID AS regra, UF AS uf FROM ${PUB()}.itens_regra_cofins_uf WHERE REGRA_COFINS_ID IN (:codigos) ORDER BY ITEM, UF`, { codigos }) : [];
	const data = linhas.map((l) => {
		const cod = Number(l.CODIGO);
		const q2 = (tipo) => qtds.filter((x) => Number(x.regra) === cod && x.tipo === tipo).reduce((s, x) => s + Number(x.qtd), 0);
		const proprias = ufs.filter((u) => Number(u.regra) === cod).map((u) => String(u.uf).trim().toUpperCase());
		const tx = textos(l, { ufs: !proprias.length || proprias.includes('*') ? ['*'] : proprias, qtd: { prod: q2('P'), serv: q2('S'), cfop: q2('C'), trans: q2('T') } });
		return {
			codigo: cod, descricao: l.DESCRICAO, prioridade: Number(l.prioridade), texto_operacao: tx.operacao, pis: tx.pis, cofins: tx.cofins,
			produtos: tx.produtos, servicos: tx.servicos, cfop: tx.cfop, transacoes: tx.transacoes, destino: e.uf && !proprias.length ? { tipo: 'N', texto: 'Sem UF (não entra no cálculo)' } : tx.destino,
			texto_emitente: tx.emitente, texto_destinatario: tx.destinatario, sem_uf: e.uf && !proprias.length,
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

/*
 * De onde vêm os itens de cada lista. `de` é o FROM (apelido "x"), `cod` e `filial` as expressões gravadas (COD_ITEM e
 * FILIAL), `nome`/`detalhe` o que a tela mostra e `texto` onde a busca procura. Listas: P produtos, C classificações
 * fiscais, G grupos de produtos, Z padronizados, S serviços, GS grupos de serviços, CF regras de CFOP, T transações e
 * F fornecedores (para a condicional).
 */
const FONTES = () => ({
	P: { de: `${PUB()}.cad_prod x`, cod: 'x.CODIGO', filial: '0', nome: 'TRIM(x.DESCRICAO)', detalhe: "NULLIF(TRIM(x.NUM_FABRICANTE), '')", texto: ['x.DESCRICAO', 'x.NUM_FABRICANTE', 'x.NUM_ORIGINAL'] },
	C: { de: `${PUB()}.class_fiscal x`, cod: 'x.CODIGO', filial: '0', nome: 'TRIM(x.NCM)', detalhe: "TRIM(SUBSTRING_INDEX(x.DESCRICAO, ';', -1))", texto: ['x.NCM', 'x.DESCRICAO'] },
	G: { de: `${PUB()}.cad_pgru x`, cod: 'x.CODIGO', filial: '0', nome: 'TRIM(x.NOME)', detalhe: 'NULL', texto: ['x.NOME'] },
	Z: { de: `${PUB()}.cad_padr x`, cod: 'x.CODIGO', filial: '0', nome: 'TRIM(x.DESCRICAO)', detalhe: "IF(x.PROD_SERV = 'S', 'Serviços', NULL)", texto: ['x.DESCRICAO'] },
	S: {
		de: `${PUB()}.cad_serv x LEFT JOIN ${PUB()}.cad_sgru g ON g.CODIGO = x.GRUPO`, cod: 'x.CODIGO', filial: '0', nome: 'TRIM(x.APLICACAO)', detalhe: 'TRIM(g.NOME)',
		texto: ['x.APLICACAO', 'g.NOME'],
	},
	GS: { de: `${PUB()}.cad_sgru x`, cod: 'x.CODIGO', filial: '0', nome: 'TRIM(x.NOME)', detalhe: 'NULL', texto: ['x.NOME'] },
	CF: { de: `${PUB()}.regras_cfop x`, cod: 'x.CODIGO', filial: '0', nome: "CONCAT(TRIM(x.CFOP), ' - ', TRIM(x.DESCRICAO))", detalhe: 'NULL', texto: ['x.CFOP', 'x.DESCRICAO'] },
	T: {
		de: `${PRI()}.transacoes x LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = x.FILIAL`, cod: 'x.CODIGO', filial: 'x.FILIAL', nome: 'TRIM(x.NOME)',
		detalhe: `CONCAT('Empresa ', x.FILIAL, ' - ', ${NOME_EMPRESA('e')})`, texto: ['x.NOME', 'x.NATUREZA'],
	},
	F: { de: `${PUB()}.cad_forn x`, cod: 'x.CODIGO', filial: '0', nome: "COALESCE(NULLIF(TRIM(x.NOME_FANTASIA), ''), TRIM(x.RAZAO_SOCIAL))", detalhe: 'TRIM(x.RAZAO_SOCIAL)', texto: ['x.RAZAO_SOCIAL', 'x.NOME_FANTASIA'] },
});
const selecao = (f) => `SELECT ${f.cod} AS codigo, ${f.filial} AS filial, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}`;
/** Lista de onde vêm os itens de um tipo gravado (PROD_SERV) na regra. */
const listaDosItens = (tipo, c) => ({ P: t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] ? c.SUBAPLIC_PROD : 'P', S: c.SUBAPLIC_SERV === 'G' ? 'GS' : 'S', C: 'CF', T: 'T' }[tipo]);

/** Nomes dos itens de uma lista: Map "codigo/filial" → { nome, detalhe }. */
async function nomes(lista, itens, tr = null) {
	const f = FONTES()[lista];
	if (!itens.length || !f) return new Map();
	const linhas = await b.consultar(`${selecao(f)} WHERE ${f.cod} IN (:cods)`, { cods: [...new Set(itens.map((x) => x.codigo))] }, tr);
	return new Map(linhas.map((l) => [`${Number(l.codigo)}/${Number(l.filial) || 0}`, { nome: l.nome || '', detalhe: l.detalhe || '' }]));
}

/** Busca da tela para incluir itens numa lista: texto (palavras no nome; número também no código), paginada. ?filial= nas transações. Com `filiais`, só as transações de empresas liberadas. */
async function buscar(lista, q = {}, filiais = null) {
	const f = FONTES()[lista];
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = [f.onde || '1 = 1'];
	const repl = {};
	if (lista === 'T' && rf.restrito(filiais)) where.push(rf.condicaoCadastro(filiais, 'x.FILIAL'));
	if (lista === 'T' && regras.inteiro(q.filial)) { where.push('x.FILIAL = :filial'); repl.filial = regras.inteiro(q.filial); }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = f.texto.map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`${f.cod} = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const limit = Math.min(Number(q.limit) || 20, 100);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${f.de} WHERE ${where.join(' AND ')}`, repl);
	const data = await b.consultar(`${selecao(f)} WHERE ${where.join(' AND ')} ORDER BY ${f.nome}, ${f.cod} LIMIT ${limit} OFFSET ${offset}`, repl);
	return { total: Number(tot.n), data: data.map((l) => ({ codigo: Number(l.codigo), filial: Number(l.filial) || 0, nome: l.nome || '', detalhe: l.detalhe || '' })) };
}

/** Regra gravada: colunas (com as opcionais que o banco não tem) + itens + UFs (para conferir conflito). null se não existe. */
async function bruta(codigo, tr = null, { travar = false } = {}) {
	const e = await estrutura(tr);
	const [linha] = await b.consultar(`SELECT * FROM ${PUB()}.regras_cofins WHERE CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, tr);
	if (!linha) return null;
	const c = { ...OPCIONAIS, ...linha };
	const itens = await b.consultar(`SELECT PROD_SERV AS tipo, COD_ITEM AS codigo, FILIAL AS filial FROM ${PUB()}.itens_regra_cofins WHERE REGRA = :codigo ORDER BY PROD_SERV, FILIAL, COD_ITEM`, { codigo: c.CODIGO }, tr);
	const ufs = e.uf ? await b.consultar(`SELECT UF AS uf FROM ${PUB()}.itens_regra_cofins_uf WHERE REGRA_COFINS_ID = :codigo ORDER BY ITEM, UF`, { codigo: c.CODIGO }, tr) : [];
	const lista = [...new Set(ufs.map((u) => String(u.uf).trim().toUpperCase()))];
	return {
		colunas: c,
		itens: itens.map((x) => ({ tipo: x.tipo, codigo: Number(x.codigo), filial: x.tipo === 'T' ? Number(x.filial) || 0 : 0 })),
		// Regra sem UF gravada não entra no cálculo; para a tela e o conflito vale como "todas"
		ufs: !lista.length || lista.includes('*') ? ['*'] : lista,
		semUf: e.uf && !lista.length,
	};
}

/** Transações da regra (bruta) de empresas não liberadas ao usuário (`filiais`: null = todas; ver ../regras_filiais.js). */
const transacoesOcultas = (g, filiais) => (g && g.colunas.APLIC_TRANS === 'E' ? g.itens.filter((x) => x.tipo === 'T' && !rf.liberada(x.filial, filiais)) : []);

/** Regra completa no formato da tela (o mesmo que o POST/PUT recebe), com o nome de cada item. A regra vale para todas as empresas: com `filiais`, só as transações não liberadas viram quantidade. */
async function ler(codigo, tr = null, { filiais = null } = {}) {
	const g = await bruta(codigo, tr);
	if (!g) return null;
	const c = g.colunas;
	const ocultas = transacoesOcultas(g, filiais);
	const comNomes = async (tipo) => {
		const proprios = g.itens.filter((x) => x.tipo === tipo && !ocultas.includes(x));
		const mapa = await nomes(listaDosItens(tipo, c), proprios, tr);
		return proprios.map((x) => {
			const n = mapa.get(`${x.codigo}/${x.filial || 0}`);
			return { codigo: x.codigo, filial: x.filial || 0, nome: n ? n.nome : '(não encontrado)', detalhe: n ? n.detalhe : '' };
		});
	};
	const tipos = String(c.TIPO_PROD || '').padEnd(10, 'N');
	const condicional = {
		grupo: Number(c.GRUPO) || 0, subgrupo: Number(c.SUBGRUPO) || 0, marca: Number(c.MARCA) || 0, classificacao_fiscal: Number(c.CLASS_FISCAL) || 0,
		fornecedor: Number(c.FORNECEDOR) || 0, tipos: t.TIPOS_PRODUTO.map((_, i) => tipos[i] === 'S'),
	};
	if (c.APLIC_PROD === 'C') {
		const [n] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${PUB()}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT TRIM(DESCRICAO) FROM ${PUB()}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT TRIM(NCM) FROM ${PUB()}.class_fiscal WHERE CODIGO = :c) AS classificacao_fiscal,
			(SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) FROM ${PUB()}.cad_forn WHERE CODIGO = :f) AS fornecedor`,
		{ g: condicional.grupo, s: condicional.subgrupo, m: condicional.marca, c: condicional.classificacao_fiscal, f: condicional.fornecedor }, tr);
		condicional.nomes = n;
	}
	const itensProd = c.APLIC_PROD === 'E' ? await comNomes('P') : [];
	const itensServ = c.APLIC_SERV === 'E' ? await comNomes('S') : [];
	const itensCfop = c.APLIC_CFOP === 'E' ? await comNomes('C') : [];
	const itensTrans = c.APLIC_TRANS === 'E' ? await comNomes('T') : [];
	const tx = textos(c, { ufs: g.ufs, qtd: { prod: itensProd.length, serv: itensServ.length, cfop: itensCfop.length, trans: itensTrans.length + ocultas.length } });
	const sn = (v, padrao = 'N') => (v === 'S' || v === 'N' ? v : padrao);
	const contribuicao = (sufixo, incidencia) => ({
		aliquota: b.r2(c[`ALIQ_${sufixo === 'PIS' ? 'PIS' : 'COFINS'}`]), cst: String(c[`CST_${sufixo}`] || '99'),
		icms_na_base: Number(incidencia) === 1 ? 'N' : 'S', ipi_na_base: sn(c[`INCIDENCIA_IPI_${sufixo}`], 'S'), ii_na_base: sn(c[`INCIDENCIA_II_${sufixo}`], 'S'),
		outras_na_base: sn(c[`INCIDENCIA_OUTRAS_${sufixo}`], 'S'), subtrair_st: sn(c[`SUBTRAIR_ICMSST_BASE_${sufixo}`]), somar_total: sn(c[`SOMAR_${sufixo}_TOTAL_NOTA_FISCAL`]),
		justificativa: (sufixo === 'PIS' ? c.JUST_PISPASEP : c.JUST_COFINS) || '',
	});
	return {
		codigo: Number(c.CODIGO), descricao: c.DESCRICAO, prioridade: regras.prioridade(c), tipo_trans: c.TIPO_TRANS,
		emitente: { origem: c.ORIGEM, regime: c.REGIME_EMIT, atividade: c.ATIV_EMIT },
		destinatario: {
			destino: c.DESTINO, pessoa: c.PESSOA_DEST, consumidor_final: c.CONSUM_FINAL, suframa: c.SUFR_DEST, atividade: c.ATIV_DEST, regime: c.REGIME_TRIBUT,
			ufs: g.ufs.includes('*') ? [] : g.ufs,
		},
		produtos: { tipo: c.APLIC_PROD, lista: t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] ? c.SUBAPLIC_PROD : 'P', itens: itensProd, condicional },
		servicos: { tipo: c.APLIC_SERV, lista: c.SUBAPLIC_SERV === 'G' ? 'G' : 'S', itens: itensServ },
		cfop: { tipo: c.APLIC_CFOP, itens: itensCfop },
		transacoes: { tipo: c.APLIC_TRANS, itens: itensTrans, ocultas: ocultas.length },
		pis: contribuicao('PIS', c.INCIDENCIA_PIS),
		cofins: contribuicao('COFINS', c.INCIDENCIA_COFINS),
		csll: { aliquota: b.r2(c.ALIQ_CSLL), justificativa: c.JUST_CSLL || '' },
		frete_base: sn(c.FRETE_BASE, 'S'), reter: sn(c.RETER_VALOR), valor_minimo_retencao: b.r2(c.VALOR_MINIMO_RETENCAO), totaliza_csll: sn(c.TOTALIZA_EM_CSLL),
		sem_uf: g.semUf,
		textos: {
			operacao: tx.operacao, pis: tx.pis, cofins: tx.cofins, csll: tx.csll, produtos: tx.produtos.texto, servicos: tx.servicos.texto, cfop: tx.cfop.texto,
			transacoes: tx.transacoes.texto, destino: tx.destino.texto, emitente: tx.emitente, destinatario: tx.destinatario,
		},
	};
}

/* Onde a regra fica gravada (código da regra no item da venda, do espelho, da pré-nota e do orçamento). */
const USOS = () => [
	{ nome: 'produto(s) em vendas/faturamentos', tabela: `${PRI()}.mvto_produtos` },
	{ nome: 'produto(s) em espelhos de nota', tabela: `${PRI()}.mvto_produtos_espelho` },
	{ nome: 'serviço(s) em vendas/faturamentos', tabela: `${PRI()}.mvto_servicos` },
	{ nome: 'serviço(s) em espelhos de nota', tabela: `${PRI()}.mvto_servicos_espelho` },
	{ nome: 'serviço(s) em pré-notas', tabela: `${PRI()}.prenota_servico` },
	{ nome: 'produto(s) em orçamentos', tabela: `${PRI()}.pro_orca` },
	{ nome: 'serviço(s) em orçamentos', tabela: `${PRI()}.ser_orca` },
];

/** Usos de cada regra: Map código → ['12 produto(s) em vendas', ...]. Tabela ou coluna que o cliente não tem é ignorada. */
async function usos(codigos, tr = null) {
	const porCodigo = new Map();
	for (const uso of USOS()) {
		try {
			const linhas = await b.consultar(`SELECT REGRA_COFINS AS codigo, COUNT(*) AS qtd FROM ${uso.tabela} WHERE REGRA_COFINS IN (:codigos) GROUP BY REGRA_COFINS`, { codigos }, tr);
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

module.exports = { LIMITE_LISTA, OPCIONAIS, estrutura, condicoes, listar, nomes, buscar, bruta, ler, textos, usos, listaDosItens, transacoesOcultas };
