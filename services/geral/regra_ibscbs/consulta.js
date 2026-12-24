const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const bancoEmpresa = require('../../../utils/banco_empresa');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');
const rf = require('../regras_filiais');

/*
 * Leituras das regras de IBS e CBS: listagem com o resumo de cada parte, a regra completa (com o nome de cada item das
 * listas), as buscas das listas da tela, o que o banco aceita (CSTs e tipos de item) e onde a regra está gravada.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const codigoDoErro = (e) => e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);
const semCrase = (banco) => String(banco).replace(/`/g, '');
const valoresEnum = (tipo) => (String(tipo || '').match(/'([^']*)'/g) || []).map((v) => v.slice(1, -1));

/*
 * Estrutura do banco (varia com a versão do SAX desktop): 24 bancos não têm DOCUMENTO_FISCAL (só regras de NF-e) e 2
 * nem a aplicação por serviços; as tabelas de UFs do CT-e só existem onde há DOCUMENTO_FISCAL. Lida uma vez por empresa.
 */
const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
async function lerEstrutura(tr) {
	const linhas = await b.consultar(`SELECT TABLE_NAME AS tabela, COLUMN_NAME AS coluna FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN ('regra_ibscbs', 'regra_ibscbs_cte_uf_origem', 'regra_ibscbs_cte_uf_destino')`, { banco: semCrase(PRI()) }, tr);
	const colunas = new Set(linhas.filter((l) => l.tabela === 'regra_ibscbs').map((l) => l.coluna));
	const tabelas = new Set(linhas.map((l) => l.tabela));
	return {
		colunas, documento: colunas.has('DOCUMENTO_FISCAL'), servico: colunas.has('APLICACAO_SERVICO') && colunas.has('SUBAPLICACAO_SERVICO'),
		cte: colunas.has('DOCUMENTO_FISCAL') && tabelas.has('regra_ibscbs_cte_uf_origem') && tabelas.has('regra_ibscbs_cte_uf_destino'),
	};
}
function estrutura(tr = null) {
	const cache = cacheEstrutura();
	if (!cache.promessa) cache.promessa = lerEstrutura(tr).catch((e) => { cache.promessa = null; throw e; });
	return cache.promessa;
}

/** FROM das regras: a tabela, ou (banco antigo) ela com as colunas que faltam nos valores de sempre. */
async function fonte(tr = null) {
	const e = await estrutura(tr);
	const faltam = [!e.documento && "'NFE' AS DOCUMENTO_FISCAL", !e.servico && "'G' AS APLICACAO_SERVICO, 'S' AS SUBAPLICACAO_SERVICO"].filter(Boolean);
	return faltam.length ? `(SELECT x.*, ${faltam.join(', ')} FROM ${PRI()}.regra_ibscbs x)` : `${PRI()}.regra_ibscbs`;
}

/** A regra (bruta) aparece para o usuário? (`filiais`: empresas liberadas, null = todas; ver ../regras_filiais.js) */
const visivel = (g, filiais) => !!g && rf.liberada(g.colunas.EMPRESA_ID, filiais);

function condicoes(q, filiais = null) {
	const where = ['1 = 1'];
	const porEmpresa = rf.condicaoRegras(filiais, 'r.EMPRESA_ID');
	if (porEmpresa) where.push(porEmpresa);
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`r.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.ID = :n${i}`); }
		// Três dígitos também buscam o CST ("000", "410"); seis, o código da classificação tributária
		if (/^\d{3}$/.test(p)) { repl[`c${i}`] = p; ou.push(`r.SITUACAO_TRIBUTARIA_ID = :c${i}`); }
		if (/^\d{6}$/.test(p)) { repl[`k${i}`] = p; ou.push(`EXISTS (SELECT 1 FROM ${PRI()}.classificacao_tributaria_ibscbs c WHERE c.ID = r.CLASSIFICACAO_TRIBUTARIA_ID AND c.CODIGO = :k${i})`); }
		// Duas letras também buscam a UF do emitente e as do destinatário (a busca do desktop olhava as UFs)
		if (/^[a-z]{2}$/i.test(p)) {
			repl[`u${i}`] = p.toUpperCase();
			ou.push(`r.UF_EMITENTE = :u${i}`, `EXISTS (SELECT 1 FROM ${PRI()}.itens_regra_ibscbs_uf u WHERE u.REGRA_IBSCBS_ID = r.ID AND u.UF_DEST = :u${i})`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.documento && t.DOCUMENTOS[String(q.documento).toUpperCase()]) { repl.documento = String(q.documento).toUpperCase(); where.push('r.DOCUMENTO_FISCAL = :documento'); }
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
	} catch (e) { /* ordem inválida: a do cálculo */ }
	return cat.ORDEM_DESKTOP;
}

const num = (v, casas = 2) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const NOME_EMPRESA = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_REDUZ), ''), TRIM(${a}.NOME_FANTASIA))`;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/**
 * Textos da regra usados na grid, na prévia, na exportação e no log. `qtd` = itens por lista; `ufs` = UFs do
 * destinatário (NF-e); `cte` = { origem, destino }; `empresa` = nome da empresa; `classificacao` = código.
 */
function textos(c, { ufs = ['*'], qtd = {}, empresa = '', cte = { origem: [], destino: [] }, classificacao = '' } = {}) {
	const cteDoc = c.DOCUMENTO_FISCAL === 'CTE';
	const pessoa = (regime, suframa, atividade, consumidor, contribuinte) => [
		regime && regime !== '*' && (t.REGIMES_DESTINATARIO[regime] || regime),
		contribuinte && contribuinte !== '*' && (contribuinte === 'S' ? 'contribuinte' : 'não contribuinte'),
		consumidor && consumidor !== '*' && (consumidor === 'S' ? 'consumidor final' : 'não consumidor final'),
		suframa && suframa !== '*' && (suframa === 'S' ? 'com SUFRAMA' : 'sem SUFRAMA'), atividade && atividade !== '*' && t.ATIVIDADES[atividade],
	].filter(Boolean).join(', ') || 'Indiferente';
	const transacao = c.TIPO_TRANSACAO && c.TIPO_TRANSACAO !== '*' ? t.TRANSACOES[c.TIPO_TRANSACAO] : '';
	const operacao = cteDoc ? 'CT-e' : ['NF-e', transacao && transacao.toLowerCase(), c.INVERTER_DESTINATARIO_EMITENTE === 'S' && 'invertida'].filter(Boolean).join(' · ');
	// Efetiva calculada (como o cálculo da nota): a gravada pelo desktop só era atualizada ao mexer no campo
	const efetivaDe = (sufixo) => regras.aliquotaEfetiva(c[`ALIQUOTA_${sufixo}`], c[`REDUCAO_ALIQUOTA_${sufixo}`]);
	const aliq = (sufixo) => num(efetivaDe(sufixo));
	const tributacao = {
		cst: String(c.SITUACAO_TRIBUTARIA_ID || ''), classificacao,
		texto: `CBS ${aliq('CBS')}% · IBS ${aliq('IBS_ESTADUAL')}% UF${efetivaDe('IBS_MUNICIPAL') ? ` + ${aliq('IBS_MUNICIPAL')}% mun.` : ''}`,
		reducao: ['CBS', 'IBS_ESTADUAL', 'IBS_MUNICIPAL'].some((s) => Number(c[`REDUCAO_ALIQUOTA_${s}`]) > 0),
		diferimento: ['CBS', 'IBS_ESTADUAL', 'IBS_MUNICIPAL'].some((s) => Number(c[`DIFERIMENTO_${s}`]) > 0),
	};
	const NA = { tipo: 'X', texto: '—' };
	const produtos = cteDoc ? NA : c.APLICACAO_PRODUTO === 'E'
		? { tipo: 'E', texto: `${qtd.prod || 0} em ${(t.LISTAS_PRODUTO[c.SUBAPLICACAO_PRODUTO] || 'itens').toLowerCase()}` }
		: { tipo: c.APLICACAO_PRODUTO, texto: { C: 'Condicional', N: 'Não aplicável' }[c.APLICACAO_PRODUTO] || 'Todos' };
	const servicos = cteDoc ? NA : c.APLICACAO_SERVICO === 'C'
		? { tipo: 'E', texto: plural(qtd.serv || 0, 'item', 'itens') } : { tipo: c.APLICACAO_SERVICO, texto: c.APLICACAO_SERVICO === 'N' ? 'Não aplicável' : 'Todos' };
	const transacoes = cteDoc ? NA : { tipo: c.APLICACAO_TRANSACAO, texto: c.APLICACAO_TRANSACAO === 'E' ? plural(qtd.trans || 0, 'transação', 'transações') : 'Todas' };
	const atividades = cteDoc ? NA : { tipo: c.APLICACAO_ATIVIDADE, texto: c.APLICACAO_ATIVIDADE === 'E' ? plural(qtd.ativ || 0, 'CNAE', 'CNAEs') : 'Todas' };
	let destino;
	if (cteDoc) destino = { tipo: 'E', texto: `${cte.origem.join(', ') || '—'} → ${cte.destino.join(', ') || '—'}` };
	else {
		const ufsTexto = ufs.includes('*') ? 'Todas as UFs' : ufs.join(', ');
		destino = { tipo: c.APLICACAO_LOCAL === 'E' || !ufs.includes('*') ? 'E' : 'G', texto: c.APLICACAO_LOCAL === 'E' ? `${ufsTexto} · ${plural(qtd.local || 0, 'cidade', 'cidades')}` : ufsTexto };
	}
	return {
		operacao, tributacao, produtos, servicos, transacoes, atividades, destino,
		empresa: Number(c.EMPRESA_ID) ? `${c.EMPRESA_ID} - ${empresa || '(não encontrada)'}` : 'Todas',
		emitente: cteDoc ? '—' : [c.UF_EMITENTE !== '*' && c.UF_EMITENTE, pessoa(c.REGIME_EMITENTE, c.SUFRAMA_EMITENTE, c.ATIVIDADE_EMITENTE)].filter(Boolean).join(' · '),
		destinatario: cteDoc ? pessoa(null, null, null, null, c.CONTRIBUINTE) : pessoa(c.REGIME_DESTINATARIO, c.SUFRAMA_DESTINATARIO, c.ATIVIDADE_DESTINATARIO, c.CONSUMIDOR_FINAL, c.CONTRIBUINTE),
	};
}

const porRegra = (linhas, id) => linhas.filter((x) => Number(x.regra) === id);

/** Listagem: { total, data }. */
async function listar(q, { extras = [], filiais = null } = {}) {
	const cond = condicoes(q, filiais);
	const catalogo = cat.colunas();
	const regrasFrom = await fonte();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${regrasFrom} r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.*, ${cat.PRIORIDADE} AS prioridade, ${NOME_EMPRESA('e')} AS nome_empresa, ct.CODIGO AS codigo_classificacao
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${regrasFrom} r LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = r.EMPRESA_ID
		LEFT JOIN ${PRI()}.classificacao_tributaria_ibscbs ct ON ct.ID = r.CLASSIFICACAO_TRIBUTARIA_ID
		WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const ids = linhas.map((l) => Number(l.ID));
	const e = await estrutura();
	const em = (sql, pular = false) => (ids.length && !pular ? b.consultar(sql, { ids }) : []);
	const qtds = await em(`SELECT REGRA_IBSCBS_ID AS regra, TIPO AS tipo, COUNT(*) AS qtd FROM ${PRI()}.itens_regra_ibscbs WHERE REGRA_IBSCBS_ID IN (:ids) GROUP BY REGRA_IBSCBS_ID, TIPO`);
	const ufs = await em(`SELECT REGRA_IBSCBS_ID AS regra, UF_DEST AS uf FROM ${PRI()}.itens_regra_ibscbs_uf WHERE REGRA_IBSCBS_ID IN (:ids) ORDER BY ITEM_ID, UF_DEST`);
	const ativ = await em(`SELECT REGRA_IBSCBS_ID AS regra, COUNT(*) AS qtd FROM ${PRI()}.atividades_regra_ibscbs WHERE REGRA_IBSCBS_ID IN (:ids) GROUP BY REGRA_IBSCBS_ID`);
	const origem = await em(`SELECT REGRA_IBSCBS_ID AS regra, UF AS uf FROM ${PRI()}.regra_ibscbs_cte_uf_origem WHERE REGRA_IBSCBS_ID IN (:ids) ORDER BY UF`, !e.cte);
	const destino = await em(`SELECT REGRA_IBSCBS_ID AS regra, UF AS uf FROM ${PRI()}.regra_ibscbs_cte_uf_destino WHERE REGRA_IBSCBS_ID IN (:ids) ORDER BY UF`, !e.cte);
	const data = linhas.map((l) => {
		const id = Number(l.ID);
		const q2 = (tipos) => porRegra(qtds, id).filter((x) => tipos.includes(x.tipo)).reduce((s, x) => s + Number(x.qtd), 0);
		const proprias = porRegra(ufs, id).map((u) => u.uf);
		const tx = textos(l, {
			ufs: proprias.length ? proprias : ['*'], empresa: l.nome_empresa, classificacao: l.codigo_classificacao || '',
			qtd: { prod: q2(['P', 'C', 'G', 'N', '']), serv: q2(['S', 'I', 'B']), trans: q2(['T']), local: q2(['L']), ativ: porRegra(ativ, id).reduce((s, x) => s + Number(x.qtd), 0) },
			cte: { origem: porRegra(origem, id).map((u) => u.uf), destino: porRegra(destino, id).map((u) => u.uf) },
		});
		return {
			codigo: id, descricao: l.DESCRICAO, documento: l.DOCUMENTO_FISCAL, prioridade: Number(l.prioridade), empresa: Number(l.EMPRESA_ID) || 0,
			operacao: tx.operacao, tributacao: tx.tributacao, produtos: tx.produtos, servicos: tx.servicos, transacoes: tx.transacoes, atividades: tx.atividades,
			destino: tx.destino, texto_empresa: tx.empresa, texto_emitente: tx.emitente, texto_destinatario: tx.destinatario,
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

/*
 * De onde vêm os itens de cada lista. `de` é o FROM (apelido "x"), `cod` e `filial` as expressões gravadas (ITEM_ID e
 * EMPRESA_ID), `nome`/`detalhe` o que a tela mostra e `texto` onde a busca procura. O CEST é o número (cad_cest tem uma
 * linha por NCM do mesmo CEST).
 */
const NUMERO_CEST = "CAST(REPLACE(c.CEST, '.', '') AS UNSIGNED)";
const FONTES = () => ({
	P: { de: `${PUB()}.cad_prod x`, cod: 'x.CODIGO', nome: 'TRIM(x.DESCRICAO)', detalhe: "NULLIF(TRIM(x.NUM_FABRICANTE), '')", texto: ['x.DESCRICAO', 'x.NUM_FABRICANTE', 'x.NUM_ORIGINAL'] },
	C: { de: `${PUB()}.class_fiscal x`, cod: 'x.CODIGO', nome: 'TRIM(x.NCM)', detalhe: "TRIM(SUBSTRING_INDEX(x.DESCRICAO, ';', -1))", texto: ['x.NCM', 'x.DESCRICAO'] },
	G: { de: `${PUB()}.cad_pgru x`, cod: 'x.CODIGO', nome: 'TRIM(x.NOME)', detalhe: 'NULL', texto: ['x.NOME'] },
	N: {
		de: `(SELECT ${NUMERO_CEST} AS CODIGO, MIN(TRIM(c.CEST)) AS CEST, MIN(TRIM(c.DESCRICAO)) AS DESCRICAO FROM ${PUB()}.cad_cest c
			WHERE ${NUMERO_CEST} > 0 GROUP BY ${NUMERO_CEST}) x`,
		cod: 'x.CODIGO', nome: 'x.CEST', detalhe: 'x.DESCRICAO', texto: ['x.CEST', 'x.DESCRICAO'],
	},
	L: {
		de: `${PUB()}.municipios x LEFT JOIN ${PUB()}.estados uf ON uf.CODIGO = x.UF`, cod: 'x.CODIGO_IBGE', nome: 'TRIM(x.NOME)', detalhe: 'uf.SIGLA',
		texto: ['x.NOME', 'uf.SIGLA'], onde: 'x.CODIGO_IBGE > 0',
	},
	T: {
		de: `${PRI()}.transacoes x LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = x.FILIAL`, cod: 'x.ID', filial: 'x.FILIAL', nome: "CONCAT(x.CODIGO, ' - ', TRIM(x.NOME))",
		detalhe: `CONCAT('Empresa ', x.FILIAL, ' - ', ${NOME_EMPRESA('e')})`, texto: ['x.NOME', 'x.NATUREZA', 'x.CODIGO'],
	},
	S: { de: `${PUB()}.cad_serv x`, cod: 'x.CODIGO', nome: 'TRIM(x.APLICACAO)', detalhe: "NULLIF(TRIM(x.CODIGO_LISTA_SERVICO), '')", texto: ['x.APLICACAO'] },
	I: { de: `${PUB()}.lista_servicos x`, cod: 'x.CODIGO', nome: "CONCAT(TRIM(x.CODIGO_SERVICO), ' - ', TRIM(x.DESCRICAO))", detalhe: 'NULL', texto: ['x.CODIGO_SERVICO', 'x.DESCRICAO'] },
	B: { de: `${PUB()}.lista_servicos_nbs x`, cod: 'x.ID', nome: "CONCAT(TRIM(x.CODIGO_SERVICO_NBS), ' - ', TRIM(x.DESCRICAO))", detalhe: 'NULL', texto: ['x.CODIGO_SERVICO_NBS', 'x.DESCRICAO'] },
	A: { de: `${PUB()}.cad_ativ x`, cod: 'x.CODIGO', nome: "CONCAT(TRIM(x.CNAE), ' - ', TRIM(x.NOME))", detalhe: 'NULL', texto: ['x.CNAE', 'x.NOME'] },
});
const selecao = (f) => `SELECT ${f.cod} AS codigo, ${f.filial || '0'} AS filial, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}`;

/** Nomes dos itens de uma lista: Map codigo → { nome, detalhe, filial }. */
async function nomes(lista, itens, tr = null) {
	const f = FONTES()[lista];
	if (!itens.length || !f) return new Map();
	const linhas = await b.consultar(`${selecao(f)} WHERE ${f.cod} IN (:cods)`, { cods: [...new Set(itens.map((x) => x.codigo))] }, tr);
	return new Map(linhas.map((l) => [Number(l.codigo), { nome: l.nome || '', detalhe: l.detalhe || '', filial: Number(l.filial) || 0 }]));
}

/** Busca da tela para incluir itens numa lista: texto (palavras; número também no código), paginada. ?filial= nas transações, só das empresas liberadas. */
async function buscar(lista, q = {}, filiais = null) {
	const f = FONTES()[lista];
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = [f.onde || '1 = 1'];
	const repl = {};
	if (lista === 'T' && regras.inteiro(q.filial)) { where.push('x.FILIAL = :filial'); repl.filial = regras.inteiro(q.filial); }
	if (lista === 'T' && rf.restrito(filiais)) where.push(rf.condicaoCadastro(filiais, 'x.FILIAL'));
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
	const so = rf.condicaoCadastro(filiais, 'x.FILIAL');
	const linhas = await b.consultar(`SELECT FILIAL AS codigo, ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.SITUACAO = 'A'${so && ` AND ${so}`} ORDER BY FILIAL`);
	return linhas.map((l) => ({ valor: String(l.codigo), texto: `${l.codigo} - ${l.nome || ''}` }));
}

/**
 * O que depende do banco para conferir a regra: os CSTs que a coluna da regra aceita (o ENUM não tem todos os da tabela
 * de situações), as exigências de cada CST, as classificações e os TIPO que o ENUM dos itens aceita (G e N só depois
 * do script_itens_regra_ibscbs_tipo.sql) e a estrutura do banco. { csts, colunas, documentos, servico, situacoes,
 * classificacoes: Map, tiposItem, listaSituacoes, listaClassificacoes }.
 */
async function contexto(tr = null) {
	const colunas = await b.consultar(`SELECT TABLE_NAME AS tabela, COLUMN_NAME AS coluna, COLUMN_TYPE AS tipo FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :banco AND ((TABLE_NAME = 'regra_ibscbs' AND COLUMN_NAME = 'SITUACAO_TRIBUTARIA_ID') OR (TABLE_NAME = 'itens_regra_ibscbs' AND COLUMN_NAME = 'TIPO'))`,
	{ banco: semCrase(PRI()) }, tr);
	const tipoDe = (tabela) => (colunas.find((c) => c.tabela === tabela) || {}).tipo;
	const aceitos = valoresEnum(tipoDe('regra_ibscbs'));
	const e = await estrutura(tr);
	// SELECT *: REGIME_TRIBUTACAO não existe em todos os bancos
	const situacoes = (await b.consultar(`SELECT * FROM ${PRI()}.situacao_tributaria_ibscbs ORDER BY ID`, {}, tr)).map((s) => ({
		cst: s.ID, descricao: String(s.DESCRICAO || '').trim(), reducao: s.REDUCAO_ALIQUOTA, diferimento: s.DIFERIMENTO, devolucao: s.DEVOLUCAO_TRIBUTO, regime: s.REGIME_TRIBUTACAO || '',
	}));
	const classificacoes = await b.consultar(`SELECT ID AS id, SITUACAO_TRIBUTARIA_IBSCBS_ID AS cst, TRIM(CODIGO) AS codigo, TRIM(DESCRICAO) AS descricao,
		DATE_FORMAT(DATA_INICIO_VIGENCIA, '%Y-%m-%d') AS inicio, DATE_FORMAT(DATA_FIM_VIGENCIA, '%Y-%m-%d') AS fim, TRIBUTACAO_REGULAR AS regular, NFE AS nfe
		FROM ${PRI()}.classificacao_tributaria_ibscbs ORDER BY CODIGO, ID`, {}, tr);
	const csts = situacoes.map((s) => s.cst).filter((c) => aceitos.includes(c));
	return {
		csts, colunas: e.colunas, documentos: e.cte ? ['NFE', 'CTE'] : ['NFE'], servico: e.servico,
		situacoes: Object.fromEntries(situacoes.map((s) => [s.cst, s])),
		classificacoes: new Map(classificacoes.map((c) => [Number(c.id), { ...c, id: Number(c.id) }])),
		tiposItem: valoresEnum(tipoDe('itens_regra_ibscbs')),
		listaSituacoes: situacoes.map((s) => ({ ...s, permitido: csts.includes(s.cst) })),
		listaClassificacoes: classificacoes.map((c) => ({ ...c, id: Number(c.id) })),
	};
}

/** Regra gravada: colunas + itens + UFs + CNAEs + UFs do CT-e (para conferir conflito). null se não existe. */
async function bruta(id, tr = null, { travar = false } = {}) {
	const e = await estrutura(tr);
	// FOR UPDATE trava a linha da própria tabela (não vale numa tabela derivada); a leitura vem da fonte
	if (travar) await b.consultar(`SELECT ID FROM ${PRI()}.regra_ibscbs WHERE ID = :id FOR UPDATE`, { id: Number(id) || 0 }, tr);
	const [c] = await b.consultar(`SELECT * FROM ${await fonte(tr)} r WHERE r.ID = :id`, { id: Number(id) || 0 }, tr);
	if (!c) return null;
	const p = { id: c.ID };
	const itens = await b.consultar(`SELECT TIPO AS tipo, ITEM_ID AS codigo, EMPRESA_ID AS filial, PAUTA_SUBST AS pauta FROM ${PRI()}.itens_regra_ibscbs WHERE REGRA_IBSCBS_ID = :id ORDER BY ID`, p, tr);
	const ufs = await b.consultar(`SELECT UF_DEST AS uf FROM ${PRI()}.itens_regra_ibscbs_uf WHERE REGRA_IBSCBS_ID = :id ORDER BY ITEM_ID, ID`, p, tr);
	const atividades = await b.consultar(`SELECT CNAE_ID AS codigo, CTM AS ctm FROM ${PRI()}.atividades_regra_ibscbs WHERE REGRA_IBSCBS_ID = :id ORDER BY ID`, p, tr);
	const origem = e.cte ? await b.consultar(`SELECT UF AS uf FROM ${PRI()}.regra_ibscbs_cte_uf_origem WHERE REGRA_IBSCBS_ID = :id ORDER BY UF`, p, tr) : [];
	const destino = e.cte ? await b.consultar(`SELECT UF AS uf FROM ${PRI()}.regra_ibscbs_cte_uf_destino WHERE REGRA_IBSCBS_ID = :id ORDER BY UF`, p, tr) : [];
	const lista = [...new Set(ufs.map((u) => String(u.uf).trim().toUpperCase()))];
	// Item gravado sem tipo (grupo ou CEST no banco sem o ajuste do ENUM): é da lista da regra
	const tipoDoItem = (x) => x.tipo || (c.APLICACAO_PRODUTO === 'E' ? c.SUBAPLICACAO_PRODUTO : '');
	return {
		colunas: c,
		itens: itens.map((x) => ({ tipo: tipoDoItem(x), codigo: Number(x.codigo), filial: Number(x.filial) || 0, pauta: Number(x.pauta) || 0 })),
		// Regra de NF-e sem UF gravada: o cálculo do SAX Web a usa para todas (decisão 9 do levantamento fiscal)
		ufs: !lista.length || lista.includes('*') ? ['*'] : lista,
		atividades: atividades.map((x) => ({ codigo: Number(x.codigo), ctm: Number(x.ctm) || 0 })),
		cte: { origem: origem.map((u) => String(u.uf).toUpperCase()), destino: destino.map((u) => String(u.uf).toUpperCase()) },
		semUf: c.DOCUMENTO_FISCAL !== 'CTE' && !lista.length,
	};
}

// Data zerada (0000-00-00, o padrão da coluna) chega como Date inválida ou texto com zeros: vira ''
const dataIso = (v) => (v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 19).replace('T', ' ')) : String(v || ''));
const dataValida = (v) => (!v || dataIso(v).startsWith('0000') ? '' : dataIso(v));

/**
 * Transações da regra (bruta) que o usuário não vê: [{ tipo: 'T', codigo, filial }]. A empresa é a do cadastro da
 * transação (ITEM_ID é o ID dela); a gravada no item vale só para a que não existe mais.
 */
async function transacoesOcultas(g, filiais, tr = null) {
	if (!g || !rf.restrito(filiais) || g.colunas.APLICACAO_TRANSACAO !== 'E') return [];
	const itens = g.itens.filter((x) => x.tipo === 'T');
	const mapa = await nomes('T', itens, tr);
	const empresaDe = (x) => (mapa.has(x.codigo) ? mapa.get(x.codigo).filial : x.filial);
	return itens.filter((x) => !rf.liberada(empresaDe(x), filiais));
}

/** Regra completa no formato da tela (o mesmo que o POST/PUT recebe), com o nome de cada item. */
async function ler(id, tr = null, { filiais = null } = {}) {
	const g = await bruta(id, tr);
	if (!visivel(g, filiais)) return null;
	const c = g.colunas;
	const comNomes = async (lista, proprios, extra = () => ({})) => {
		const mapa = await nomes(lista, proprios, tr);
		return proprios.map((x) => {
			const n = mapa.get(x.codigo);
			return { codigo: x.codigo, nome: n ? n.nome : '(não encontrado)', detalhe: n ? n.detalhe : '', ...extra(x, n) };
		});
	};
	const ocultas = await transacoesOcultas(g, filiais, tr);
	const doTipo = (tipos) => g.itens.filter((x) => tipos.includes(x.tipo) && !ocultas.includes(x));
	const lista = t.LISTAS_PRODUTO[c.SUBAPLICACAO_PRODUTO] ? c.SUBAPLICACAO_PRODUTO : 'P';
	const tipos = String(c.TIPO_PRODUTO || '').padEnd(10, 'N');
	const condicional = {
		grupo: Number(c.GRUPO_ID) || 0, subgrupo: Number(c.SUBGRUPO_ID) || 0, marca: Number(c.MARCA_ID) || 0, classificacao_fiscal: Number(c.CLASSIFICACAO_FISCAL_ID) || 0,
		tipos: t.TIPOS_PRODUTO.map((_, i) => tipos[i] === 'S'),
	};
	if (c.APLICACAO_PRODUTO === 'C') {
		const [n] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${PUB()}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT TRIM(DESCRICAO) FROM ${PUB()}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT TRIM(NCM) FROM ${PUB()}.class_fiscal WHERE CODIGO = :c) AS classificacao_fiscal`,
		{ g: condicional.grupo, s: condicional.subgrupo, m: condicional.marca, c: condicional.classificacao_fiscal }, tr);
		condicional.nomes = n;
	}
	const [emp] = Number(c.EMPRESA_ID) ? await b.consultar(`SELECT ${NOME_EMPRESA('x')} AS nome FROM ${PRI()}.empresas x WHERE x.FILIAL = :f`, { f: c.EMPRESA_ID }, tr) : [];
	const itensProd = c.APLICACAO_PRODUTO === 'E' ? await comNomes(lista, doTipo([lista]), (x) => (lista === 'P' ? { pauta: x.pauta } : {})) : [];
	const itensLocal = c.APLICACAO_LOCAL === 'E' ? await comNomes('L', doTipo(['L'])) : [];
	const itensTrans = c.APLICACAO_TRANSACAO === 'E' ? await comNomes('T', doTipo(['T']), (x, n) => ({ filial: x.filial || (n ? n.filial : 0) })) : [];
	const itensServ = [];
	if (c.APLICACAO_SERVICO === 'C') for (const tipo of ['S', 'I', 'B']) itensServ.push(...await comNomes(tipo, doTipo([tipo]), () => ({ tipo })));
	const itensAtiv = c.APLICACAO_ATIVIDADE === 'E' ? await comNomes('A', g.atividades, (x) => ({ ctm: x.ctm })) : [];
	const classificacoes = await b.consultar(`SELECT ID AS id, TRIM(CODIGO) AS codigo, TRIM(DESCRICAO) AS descricao, TRIBUTACAO_REGULAR AS regular FROM ${PRI()}.classificacao_tributaria_ibscbs
		WHERE ID IN (:ids)`, { ids: [Number(c.CLASSIFICACAO_TRIBUTARIA_ID) || 0, Number(c.CLASSIFICACAO_TRIBUT_REGULAR_ID) || 0] }, tr);
	const classe = (cid) => classificacoes.find((x) => Number(x.id) === Number(cid)) || null;
	const principal = classe(c.CLASSIFICACAO_TRIBUTARIA_ID);
	const exigeRegular = !!principal && principal.regular === t.TRIBUTACAO_REGULAR_EXIGIDA;
	const tx = textos(c, {
		ufs: g.ufs, empresa: emp && emp.nome, cte: g.cte, classificacao: principal ? principal.codigo : '',
		qtd: { prod: itensProd.length, serv: itensServ.length, trans: itensTrans.length + ocultas.length, local: itensLocal.length, ativ: itensAtiv.length },
	});
	const tributo = (sufixo) => ({
		aliquota: b.r2(c[`ALIQUOTA_${sufixo}`]), reducao: b.r2(c[`REDUCAO_ALIQUOTA_${sufixo}`]), efetiva: regras.aliquotaEfetiva(c[`ALIQUOTA_${sufixo}`], c[`REDUCAO_ALIQUOTA_${sufixo}`]),
		diferimento: b.r2(c[`DIFERIMENTO_${sufixo}`]), devolucao: c[`DEVOLUCAO_${sufixo}`] === 'S' ? 'S' : 'N',
	});
	return {
		codigo: Number(c.ID), descricao: c.DESCRICAO, documento: c.DOCUMENTO_FISCAL === 'CTE' ? 'CTE' : 'NFE', prioridade: regras.prioridade(c),
		data_cadastro: dataValida(c.DATA_CADASTRO), data_recadastro: dataValida(c.DATA_RECADASTRO), empresa: Number(c.EMPRESA_ID) || 0,
		tipo_transacao: c.TIPO_TRANSACAO, inverter: c.INVERTER_DESTINATARIO_EMITENTE === 'S' ? 'S' : 'N',
		emitente: { uf: c.UF_EMITENTE, regime: c.REGIME_EMITENTE, suframa: c.SUFRAMA_EMITENTE, atividade: c.ATIVIDADE_EMITENTE },
		destinatario: {
			ufs: g.ufs.includes('*') ? [] : g.ufs, consumidor_final: c.CONSUMIDOR_FINAL === 'T' ? '*' : c.CONSUMIDOR_FINAL, contribuinte: c.CONTRIBUINTE,
			regime: c.REGIME_DESTINATARIO, suframa: c.SUFRAMA_DESTINATARIO, atividade: c.ATIVIDADE_DESTINATARIO, uf_cabecalho: c.UF_DESTINATARIO,
		},
		origens: regras.origensDe(c.ORIGEM_CST),
		localidades: { tipo: c.APLICACAO_LOCAL, itens: itensLocal },
		transacoes: { tipo: c.APLICACAO_TRANSACAO, itens: itensTrans, ocultas: ocultas.length },
		produtos: { tipo: c.APLICACAO_PRODUTO, lista, itens: itensProd, condicional },
		servicos: { tipo: c.APLICACAO_SERVICO, itens: itensServ },
		atividades: { tipo: c.APLICACAO_ATIVIDADE, itens: itensAtiv },
		cte: { contribuinte: c.CONTRIBUINTE, ufs_origem: g.cte.origem, ufs_destino: g.cte.destino },
		tributacao: {
			cst: String(c.SITUACAO_TRIBUTARIA_ID || ''), classificacao: Number(c.CLASSIFICACAO_TRIBUTARIA_ID) || 0,
			classificacao_texto: principal ? `${principal.codigo} - ${principal.descricao}` : '',
			ibs_estadual: tributo('IBS_ESTADUAL'), ibs_municipal: tributo('IBS_MUNICIPAL'), cbs: tributo('CBS'),
		},
		regular: {
			exigida: exigeRegular, cst: String(c.SITUACAO_TRIBUTARIA_REGULAR_ID || ''), classificacao: Number(c.CLASSIFICACAO_TRIBUT_REGULAR_ID) || 0,
			classificacao_texto: classe(c.CLASSIFICACAO_TRIBUT_REGULAR_ID) ? `${classe(c.CLASSIFICACAO_TRIBUT_REGULAR_ID).codigo} - ${classe(c.CLASSIFICACAO_TRIBUT_REGULAR_ID).descricao}` : '',
			ibs_estadual: b.r2(c.ALIQUOTA_IBS_ESTADUAL_REGULAR), ibs_municipal: b.r2(c.ALIQUOTA_IBS_MUNICIPAL_REGULAR), cbs: b.r2(c.ALIQUOTA_CBS_REGULAR),
		},
		sem_uf: g.semUf,
		textos: {
			operacao: tx.operacao, tributacao: tx.tributacao, produtos: tx.produtos.texto, servicos: tx.servicos.texto, transacoes: tx.transacoes.texto,
			atividades: tx.atividades.texto, destino: tx.destino.texto, empresa: tx.empresa, emitente: tx.emitente, destinatario: tx.destinatario,
		},
	};
}

/* Onde a regra fica gravada (REGRA_IBSCBS_ID no IBS/CBS do item da venda, do orçamento, da pré-nota e do CT-e). */
const USOS = () => [
	{ nome: 'produto(s) em vendas/faturamentos', tabela: `${PRI()}.mvto_produtos_ibscbs` },
	{ nome: 'serviço(s) em vendas/faturamentos', tabela: `${PRI()}.mvto_servico_ibscbs` },
	{ nome: 'produto(s) em orçamentos', tabela: `${PRI()}.pro_orca_ibscbs` },
	{ nome: 'serviço(s) em orçamentos', tabela: `${PRI()}.ser_orca_ibscbs` },
	{ nome: 'serviço(s) em pré-notas', tabela: `${PRI()}.prenota_servico_ibscbs` },
	{ nome: 'CT-e(s)', tabela: `${PRI()}.cte_ibscbs` },
];

/** Usos de cada regra: Map código → ['12 produto(s) em vendas', ...]. Tabela que o cliente não tem é ignorada. */
async function usos(ids, tr = null) {
	const porCodigo = new Map();
	for (const uso of USOS()) {
		try {
			const linhas = await b.consultar(`SELECT REGRA_IBSCBS_ID AS codigo, COUNT(*) AS qtd FROM ${uso.tabela} WHERE REGRA_IBSCBS_ID IN (:ids) GROUP BY REGRA_IBSCBS_ID`, { ids }, tr);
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

/**
 * Código da regra nova: acima da maior regra e do maior código gravado nos documentos. O MySQL (5.x) volta o
 * AUTO_INCREMENT para o maior ID + 1 quando reinicia: regra excluída no desktop tinha o código reaproveitado e a regra
 * nova "herdava" as notas da antiga (no aguia, 308 serviços apontam para a regra 3, que já não existe). O FOR UPDATE no
 * MAX trava o fim do índice e enfileira duas inclusões ao mesmo tempo.
 */
async function proximoCodigo(tr) {
	const [r] = await b.consultar(`SELECT COALESCE(MAX(ID), 0) AS maior FROM ${PRI()}.regra_ibscbs FOR UPDATE`, {}, tr);
	let maior = Number(r.maior) || 0;
	for (const uso of USOS()) {
		try {
			const [u] = await b.consultar(`SELECT COALESCE(MAX(REGRA_IBSCBS_ID), 0) AS maior FROM ${uso.tabela}`, {}, tr);
			maior = Math.max(maior, Number(u.maior) || 0);
		} catch (e) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(e))) throw e;
		}
	}
	return maior + 1;
}

module.exports = { LIMITE_LISTA, estrutura, fonte, proximoCodigo, condicoes, visivel, listar, nomes, buscar, opcoesEmpresas, contexto, bruta, transacoesOcultas, ler, textos, usos };
