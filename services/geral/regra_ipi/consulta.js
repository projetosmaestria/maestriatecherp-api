const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras das regras de IPI e II: listagem com o resumo de cada parte, a regra completa (com o nome de cada item
 * das listas), as buscas das listas da tela e onde a regra está gravada (para não excluir regra em uso).
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const codigoDoErro = (e) => e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);

/*
 * Empresas (filiais) liberadas ao usuário (utils/filiais_usuario.js: null = todas, [] = nenhuma). Ele vê as regras de
 * todas as empresas (FILIAL 0) e as das empresas liberadas. Numa regra de todas as empresas, as transações de empresa
 * não liberada aparecem só como quantidade (`ocultas`) e continuam na regra ao gravar.
 */
const restrito = (filiais) => filiais !== null && filiais !== undefined;
const numeros = (filiais) => filiais.map(Number).filter(Number.isInteger);
function condicaoFiliais(filiais, coluna = 'r.FILIAL') {
	return restrito(filiais) ? `IFNULL(${coluna}, 0) IN (${[0, ...numeros(filiais)].join(',')})` : '';
}
const liberada = (filial, filiais) => !restrito(filiais) || !Number(filial) || numeros(filiais).includes(Number(filial));
/** A regra (bruta) aparece para o usuário? */
const visivel = (g, filiais) => !!g && liberada(g.colunas.FILIAL, filiais);
/** Transações da regra (bruta) que o usuário não vê: [{ tipo: 'T', codigo, filial }]. */
const transacoesOcultas = (g, filiais) => (g && g.colunas.APLIC_TRANS === 'E' ? g.itens.filter((x) => x.tipo === 'T' && !liberada(x.filial, filiais)) : []);

function condicoes(q, filiais = null) {
	const where = ['1 = 1'];
	const porFilial = condicaoFiliais(filiais);
	if (porFilial) where.push(porFilial);
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`r.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.CODIGO = :n${i}`); }
		// Dois dígitos também buscam o CST ("50", "53")
		if (/^\d{2}$/.test(p)) { repl[`c${i}`] = p; ou.push(`r.CST_IPI = :c${i}`); }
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

/** Textos da regra usados na grid, na prévia, na exportação e no log. `empresa` = nome da empresa da regra. */
function textos(c, { ufs = ['*'], qtd = {}, empresa = '' } = {}) {
	const dominio = { N: 'nacional', I: 'internacional' }[c.DOMINIO];
	const transacao = c.TIPO_TRANS === '*' ? '' : t.TRANSACOES[c.TIPO_TRANS];
	const operacao = [t.ENTRADA_SAIDA[c.ENT_SAI], dominio, transacao && transacao.toLowerCase()].filter(Boolean).join(' · ');
	const comValor = t.CSTS_COM_VALOR.includes(String(c.CST_IPI));
	const ipi = !comValor ? 'Sem valor' : c.TIPO_TRIBUT_IPI === 'V' ? `R$ ${num(c.ALIQ_VAL_IPI, 4)} por unidade` : `${num(c.ALIQ_VAL_IPI)}%`;
	const produtos = c.APLIC_PROD === 'E'
		? { tipo: 'E', texto: `${qtd.prod || 0} em ${(t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] || t.LISTAS_PRODUTO.P).rotulo.toLowerCase()}` }
		: { tipo: c.APLIC_PROD, texto: c.APLIC_PROD === 'C' ? 'Condicional' : 'Geral' };
	const transacoes = { tipo: c.APLIC_TRANS, texto: c.APLIC_TRANS === 'E' ? plural(qtd.trans || 0, 'transação', 'transações') : c.APLIC_TRANS === 'N' ? 'Não aplicável' : 'Todas' };
	const ufsTexto = ufs.includes('*') ? 'Todas as UFs' : ufs.join(', ');
	const destino = { tipo: c.APLIC_LOCAL === 'E' || !ufs.includes('*') ? 'E' : 'G', texto: c.APLIC_LOCAL === 'E' ? `${ufsTexto} · ${plural(qtd.local || 0, 'cidade', 'cidades')}` : ufsTexto };
	const pessoa = (regime, suframa, atividade, consumidor) => [
		regime !== '*' && t.REGIMES[regime], consumidor && consumidor !== '*' && (consumidor === 'S' ? 'consumidor final' : 'não consumidor final'),
		suframa !== '*' && (suframa === 'S' ? 'com SUFRAMA' : 'sem SUFRAMA'), atividade !== '*' && t.ATIVIDADES[atividade],
	].filter(Boolean).join(', ') || 'Indiferente';
	return {
		operacao, ipi, produtos, transacoes, destino,
		cst: { codigo: String(c.CST_IPI), texto: t.NOME_CST[String(c.CST_IPI)] || '' },
		empresa: Number(c.FILIAL) ? `${c.FILIAL} - ${empresa || '(não encontrada)'}` : 'Todas',
		emitente: pessoa(c.REGIME_EMIT, c.SUFR_EMIT, c.ATIV_EMIT),
		destinatario: pessoa(c.REGIME_DEST, c.SUFR_DEST, c.ATIV_DEST, c.CONSUM_FINAL),
	};
}

/** Listagem: { total, data }. */
async function listar(q, { extras = [], filiais = null } = {}) {
	const cond = condicoes(q, filiais);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PUB()}.regras_ipi_ii r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.CODIGO, r.DESCRICAO, r.FILIAL, r.ENT_SAI, r.DOMINIO, r.TIPO_TRANS, r.REGIME_EMIT, r.SUFR_EMIT, r.ATIV_EMIT,
			r.REGIME_DEST, r.CONSUM_FINAL, r.SUFR_DEST, r.ATIV_DEST, r.APLIC_LOCAL, r.APLIC_PROD, r.APLIC_TRANS, r.SUBAPLIC_PROD, r.CST_IPI,
			r.TIPO_TRIBUT_IPI, r.ALIQ_VAL_IPI, ${cat.PRIORIDADE} AS prioridade, ${NOME_EMPRESA('e')} AS nome_empresa
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PUB()}.regras_ipi_ii r LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = r.FILIAL
		WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const codigos = linhas.map((l) => Number(l.CODIGO));
	const qtds = codigos.length ? await b.consultar(`SELECT REGRA AS regra, TIPO AS tipo, COUNT(*) AS qtd FROM ${PUB()}.itens_regra_ipi_ii WHERE REGRA IN (:codigos) GROUP BY REGRA, TIPO`, { codigos }) : [];
	const ufs = codigos.length ? await b.consultar(`SELECT REGRA_IPI_II_ID AS regra, UF AS uf FROM ${PUB()}.itens_regra_ipi_ii_uf WHERE REGRA_IPI_II_ID IN (:codigos) ORDER BY ITEM, UF`, { codigos }) : [];
	const data = linhas.map((l) => {
		const cod = Number(l.CODIGO);
		const q2 = (tipos) => qtds.filter((x) => Number(x.regra) === cod && tipos.includes(x.tipo)).reduce((s, x) => s + Number(x.qtd), 0);
		const proprias = ufs.filter((u) => Number(u.regra) === cod).map((u) => u.uf);
		const tx = textos(l, { ufs: proprias.length ? proprias : ['*'], qtd: { prod: q2(['P', 'O']), trans: q2(['T']), local: q2(['L']) }, empresa: l.nome_empresa });
		return {
			codigo: cod, descricao: l.DESCRICAO, prioridade: Number(l.prioridade), ent_sai: l.ENT_SAI, filial: Number(l.FILIAL) || 0,
			operacao: tx.operacao, cst: tx.cst, texto_ipi: tx.ipi, produtos: tx.produtos, transacoes: tx.transacoes, destino: tx.destino,
			texto_empresa: tx.empresa, texto_emitente: tx.emitente, texto_destinatario: tx.destinatario,
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

/*
 * De onde vêm os itens de cada lista. `de` é o FROM (apelido "x"), `cod` e `filial` as expressões gravadas (COD_ITEM e
 * FILIAL), `nome`/`detalhe` o que a tela mostra e `texto` onde a busca procura. A origem é uma lista fixa.
 */
const FONTES = () => ({
	P: { de: `${PUB()}.cad_prod x`, cod: 'x.CODIGO', filial: '0', nome: 'TRIM(x.DESCRICAO)', detalhe: "NULLIF(TRIM(x.NUM_FABRICANTE), '')", texto: ['x.DESCRICAO', 'x.NUM_FABRICANTE', 'x.NUM_ORIGINAL'] },
	C: { de: `${PUB()}.class_fiscal x`, cod: 'x.CODIGO', filial: '0', nome: 'TRIM(x.NCM)', detalhe: "TRIM(SUBSTRING_INDEX(x.DESCRICAO, ';', -1))", texto: ['x.NCM', 'x.DESCRICAO'] },
	G: { de: `${PUB()}.cad_pgru x`, cod: 'x.CODIGO', filial: '0', nome: 'TRIM(x.NOME)', detalhe: 'NULL', texto: ['x.NOME'] },
	L: {
		de: `${PUB()}.municipios x LEFT JOIN ${PUB()}.estados uf ON uf.CODIGO = x.UF`, cod: 'x.CODIGO_IBGE', filial: '0', nome: 'TRIM(x.NOME)', detalhe: 'uf.SIGLA',
		texto: ['x.NOME', 'uf.SIGLA'], onde: 'x.CODIGO_IBGE > 0',
	},
	T: {
		de: `${PRI()}.transacoes x LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = x.FILIAL`, cod: 'x.CODIGO', filial: 'x.FILIAL', nome: 'TRIM(x.NOME)',
		detalhe: `CONCAT('Empresa ', x.FILIAL, ' - ', ${NOME_EMPRESA('e')})`, texto: ['x.NOME', 'x.NATUREZA'],
	},
	empresas: { de: `${PRI()}.empresas x`, cod: 'x.FILIAL', filial: '0', nome: NOME_EMPRESA('x'), detalhe: 'TRIM(x.CNPJ)', texto: ['x.NOME_REDUZ', 'x.NOME_FANTASIA'], onde: "x.SITUACAO = 'A'" },
});
const selecao = (f) => `SELECT ${f.cod} AS codigo, ${f.filial} AS filial, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}`;
const origens = () => t.ORIGENS.map(([codigo, nome]) => ({ codigo, filial: 0, nome: `${codigo} - ${nome}`, detalhe: '' }));

/** Nomes dos itens de uma lista: Map "codigo/filial" → { nome, detalhe }. */
async function nomes(lista, itens, tr = null) {
	if (!itens.length) return new Map();
	if (lista === 'O') return new Map(origens().map((o) => [`${o.codigo}/0`, o]));
	const f = FONTES()[lista];
	if (!f) return new Map();
	const linhas = await b.consultar(`${selecao(f)} WHERE ${f.cod} IN (:cods)`, { cods: [...new Set(itens.map((x) => x.codigo))] }, tr);
	return new Map(linhas.map((l) => [`${Number(l.codigo)}/${Number(l.filial) || 0}`, { nome: l.nome || '', detalhe: l.detalhe || '' }]));
}

/** Busca da tela para incluir itens numa lista: texto (palavras no nome; número também no código), paginada. ?filial= nas transações, só das empresas liberadas. */
async function buscar(lista, q = {}, filiais = null) {
	if (lista === 'O') {
		const termo = String(q.texto || '').trim().toLowerCase();
		const data = origens().filter((o) => !termo || o.nome.toLowerCase().includes(termo));
		return { total: data.length, data };
	}
	const f = FONTES()[lista];
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = [f.onde || '1 = 1'];
	const repl = {};
	if (lista === 'T' && regras.inteiro(q.filial)) { where.push('x.FILIAL = :filial'); repl.filial = regras.inteiro(q.filial); }
	if (restrito(filiais) && ['T', 'empresas'].includes(lista)) where.push(filiais.length ? `x.FILIAL IN (${numeros(filiais).join(',')})` : '1 = 0');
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
	return { total: Number(tot.n), data: data.map((l) => ({ codigo: Number(l.codigo), filial: Number(l.filial) || 0, nome: l.nome || '', detalhe: l.detalhe || '' })) };
}

/** Empresas ativas (só as liberadas ao usuário) para a tela e o filtro avançado: [{ valor, texto }]. */
async function opcoesEmpresas(filiais = null) {
	if (restrito(filiais) && !filiais.length) return [];
	const so = restrito(filiais) ? ` AND x.FILIAL IN (${numeros(filiais).join(',')})` : '';
	const linhas = await b.consultar(`SELECT FILIAL AS codigo, ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.SITUACAO = 'A'${so} ORDER BY FILIAL`);
	return linhas.map((l) => ({ valor: String(l.codigo), texto: `${l.codigo} - ${l.nome || ''}` }));
}

/** Regra gravada: colunas + itens + UFs (para conferir conflito). null se não existe. */
async function bruta(codigo, tr = null, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT * FROM ${PUB()}.regras_ipi_ii WHERE CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, tr);
	if (!c) return null;
	const itens = await b.consultar(`SELECT TIPO AS tipo, COD_ITEM AS codigo, FILIAL AS filial FROM ${PUB()}.itens_regra_ipi_ii WHERE REGRA = :codigo ORDER BY TIPO, FILIAL, COD_ITEM`, { codigo: c.CODIGO }, tr);
	const ufs = await b.consultar(`SELECT UF AS uf FROM ${PUB()}.itens_regra_ipi_ii_uf WHERE REGRA_IPI_II_ID = :codigo ORDER BY ITEM, UF`, { codigo: c.CODIGO }, tr);
	const lista = [...new Set(ufs.map((u) => String(u.uf).trim().toUpperCase()))];
	return {
		colunas: c,
		itens: itens.map((x) => ({ tipo: x.tipo, codigo: Number(x.codigo), filial: x.tipo === 'T' ? Number(x.filial) || 0 : 0 })),
		// Regra sem UF gravada (cadastro antigo) não entra no cálculo; para a tela e o conflito vale como "todas"
		ufs: !lista.length || lista.includes('*') ? ['*'] : lista,
		semUf: !lista.length,
	};
}

const dataIso = (v) => (v instanceof Date ? v.toISOString().slice(0, 19).replace('T', ' ') : String(v || ''));

/** Regra completa no formato da tela (o mesmo que o POST/PUT recebe), com o nome de cada item. null se não existe ou não é visível. */
async function ler(codigo, tr = null, { filiais = null } = {}) {
	const g = await bruta(codigo, tr);
	if (!visivel(g, filiais)) return null;
	const ocultas = transacoesOcultas(g, filiais);
	const c = g.colunas;
	const comNomes = async (lista, tipos) => {
		const proprios = g.itens.filter((x) => tipos.includes(x.tipo) && !ocultas.includes(x));
		const mapa = await nomes(lista, proprios, tr);
		return proprios.map((x) => {
			const n = mapa.get(`${x.codigo}/${x.filial || 0}`);
			return { codigo: x.codigo, filial: x.filial || 0, nome: n ? n.nome : '(não encontrado)', detalhe: n ? n.detalhe : '' };
		});
	};
	const lista = t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] ? c.SUBAPLIC_PROD : 'P';
	const tipos = String(c.TIPO_PROD || '').padEnd(10, 'N');
	const condicional = {
		grupo: Number(c.GRUPO) || 0, subgrupo: Number(c.SUBGRUPO) || 0, marca: Number(c.MARCA) || 0, classificacao_fiscal: Number(c.CLASS_FISCAL) || 0,
		origem: Number(c.ORIGEM_CST) >= 0 ? Number(c.ORIGEM_CST) : -1, tipos: t.TIPOS_PRODUTO.map((_, i) => tipos[i] === 'S'),
	};
	if (c.APLIC_PROD === 'C') {
		const [n] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${PUB()}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT TRIM(DESCRICAO) FROM ${PUB()}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT TRIM(NCM) FROM ${PUB()}.class_fiscal WHERE CODIGO = :c) AS classificacao_fiscal`,
		{ g: condicional.grupo, s: condicional.subgrupo, m: condicional.marca, c: condicional.classificacao_fiscal }, tr);
		condicional.nomes = n;
	}
	const [emp] = Number(c.FILIAL) ? await b.consultar(`SELECT ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.FILIAL = :f`, { f: c.FILIAL }, tr) : [];
	const itensProd = c.APLIC_PROD === 'E' ? await comNomes(lista, lista === 'O' ? ['O'] : ['P']) : [];
	const itensLocal = c.APLIC_LOCAL === 'E' ? await comNomes('L', ['L']) : [];
	const itensTrans = c.APLIC_TRANS === 'E' ? await comNomes('T', ['T']) : [];
	const tx = textos(c, { ufs: g.ufs, qtd: { prod: itensProd.length, trans: itensTrans.length + ocultas.length, local: itensLocal.length }, empresa: emp && emp.nome });
	const sn = (v) => (v === 'S' ? 'S' : 'N');
	return {
		codigo: Number(c.CODIGO), descricao: c.DESCRICAO, prioridade: regras.prioridade(c), data_regra: dataIso(c.DATA_REGRA).startsWith('0000') ? '' : dataIso(c.DATA_REGRA),
		filial: Number(c.FILIAL) || 0, ent_sai: c.ENT_SAI, dominio: c.DOMINIO, tipo_trans: c.TIPO_TRANS,
		emitente: { regime: c.REGIME_EMIT, suframa: c.SUFR_EMIT, atividade: c.ATIV_EMIT },
		destinatario: { regime: c.REGIME_DEST, consumidor_final: c.CONSUM_FINAL, suframa: c.SUFR_DEST, atividade: c.ATIV_DEST, ufs: g.ufs.includes('*') ? [] : g.ufs },
		localidades: { tipo: c.APLIC_LOCAL, itens: itensLocal },
		transacoes: { tipo: c.APLIC_TRANS, itens: itensTrans, ocultas: ocultas.length },
		produtos: { tipo: c.APLIC_PROD, lista, itens: itensProd, condicional },
		ipi: {
			cst: String(c.CST_IPI), tipo_tributacao: c.TIPO_TRIBUT_IPI === 'V' ? 'V' : 'A', aliquota: Number(c.ALIQ_VAL_IPI) || 0, frete_base: sn(c.FRETE_BASE),
			subtrai_desconto: sn(c.SUBTRAI_DESCONTO_BASE_IPI), livro_fiscal: c.LIVRO_FISC_IPI || 'T', creditar: sn(c.CREDITAR_IPI), selo: Number(c.SELO) || 0,
			qtde_selos: Number(c.QTDE_SELOS) || 0, classe_enquadramento: c.CLASSE_ENQ || '', enquadramento: String(c.ENQ_LEGAL || '999'), justificativa: c.JUST_IPI || '',
		},
		ii: { tec: b.r2(c.TEC), incide_total_produtos: sn(c.II_INCIDE_TOTAL_PRODUTOS) },
		sem_uf: g.semUf,
		textos: { operacao: tx.operacao, cst: tx.cst, ipi: tx.ipi, produtos: tx.produtos.texto, transacoes: tx.transacoes.texto, destino: tx.destino.texto, empresa: tx.empresa, emitente: tx.emitente, destinatario: tx.destinatario },
	};
}

/* Onde a regra fica gravada (código da regra no item da venda, do espelho, da compra e do orçamento). */
const USOS = () => [
	{ nome: 'produto(s) em vendas/faturamentos', tabela: `${PRI()}.mvto_produtos` },
	{ nome: 'produto(s) em espelhos de nota', tabela: `${PRI()}.mvto_produtos_espelho` },
	{ nome: 'produto(s) em compras', tabela: `${PRI()}.pro_comp` },
	{ nome: 'produto(s) em orçamentos', tabela: `${PRI()}.pro_orca` },
];

/** Usos de cada regra: Map código → ['12 produto(s) em vendas', ...]. Tabela que o cliente não tem é ignorada. */
async function usos(codigos, tr = null) {
	const porCodigo = new Map();
	for (const uso of USOS()) {
		try {
			const linhas = await b.consultar(`SELECT REGRA_IPI AS codigo, COUNT(*) AS qtd FROM ${uso.tabela} WHERE REGRA_IPI IN (:codigos) GROUP BY REGRA_IPI`, { codigos }, tr);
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

module.exports = { LIMITE_LISTA, condicoes, condicaoFiliais, liberada, visivel, transacoesOcultas, listar, nomes, buscar, opcoesEmpresas, bruta, ler, textos, usos };
