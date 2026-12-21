const b = require('../../financeiro/baixa/banco');

/*
 * Leitura do que a nota de saída manual precisa (só SELECT): transação, série, empresa, parâmetros do sistema,
 * destinatário (cliente ou fornecedor), forma de pagamento, produtos e as notas de origem/referenciadas.
 */

const num = (v) => Number(v) || 0;

async function primeira(sql, r, t) {
	const [l] = await b.consultar(sql, r, t);
	return l || null;
}

const transacao = (filial, codigo, t = null) => primeira(`SELECT * FROM ${b.PRI()}.transacoes WHERE FILIAL = :filial AND CODIGO = :codigo`, { filial, codigo }, t);
const serie = (codigo, t = null) => primeira(`SELECT * FROM ${b.PRI()}.series WHERE CODIGO = :codigo`, { codigo }, t);
const empresa = (filial, t = null) => primeira(`SELECT * FROM ${b.PRI()}.empresas WHERE FILIAL = :filial`, { filial }, t);

async function parametros(t = null) {
	return (await primeira(`SELECT * FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => null)) || {};
}

/** Destinatário com os campos usados pela nota (os dois cadastros têm nomes diferentes). */
async function destinatario(cliFor, codigo, t = null) {
	if (!num(codigo)) return null;
	if (cliFor === 'F') {
		const f = await primeira(`SELECT * FROM ${b.PUB()}.cad_forn WHERE CODIGO = :codigo`, { codigo }, t);
		if (!f) return null;
		return {
			tipo: 'F', codigo: num(f.CODIGO), nome: String(f.RAZAO_SOCIAL || f.NOME_FANTASIA || '').trim(), ativo: String(f.ATIVO || 'S').toUpperCase() !== 'N',
			bloqueado: false, estado: String(f.ESTADO || '').trim().toUpperCase(), endereco: f.ENDERECO, numero: f.NUMERO, complemento: f.COMPLEMENTO,
			bairro: f.BAIRRO, cidade: f.CIDADE, cep: f.CEP, ibge: num(f.COD_CIDADE_IBGE), linha: f,
		};
	}
	const c = await primeira(`SELECT * FROM ${b.PUB()}.cad_clie WHERE CODIGO = :codigo`, { codigo }, t);
	if (!c) return null;
	return {
		tipo: 'C', codigo: num(c.CODIGO), nome: String(c.NOME || c.APELIDO || '').trim(), ativo: String(c.ATIVO || 'S').toUpperCase() !== 'N',
		bloqueado: String(c.BLOQUEADO || 'N').toUpperCase() === 'S', estado: String(c.ESTADO || '').trim().toUpperCase(), fisJur: String(c.FIS_JUR || '').trim().toUpperCase(),
		endereco: c.ENDERECO, numero: c.NUMERO, complemento: c.COMPLEMENTO, bairro: c.BAIRRO, cidade: c.CIDADE, cep: c.CEP, ibge: num(c.COD_CIDADE_IBGE),
		vendedor: num(c.VENDEDOR), tabela: num(c.COD_TABELA), forma: num(c.FORMA_PAGAMENTO_PADRAO_ID), tipoRecebimento: num(c.TIPO_RECEBIMENTO_PADRAO_ID),
		redeGrupo: num(c.REDE_GRUPO), linha: c,
	};
}

const forma = (codigo, t = null) => (num(codigo) ? primeira(`SELECT * FROM ${b.PUB()}.cad_fpgt WHERE CODIGO = :codigo`, { codigo }, t) : Promise.resolve(null));

async function produtos(codigos, t = null) {
	const lista = [...new Set(codigos.map(num).filter(Boolean))];
	if (!lista.length) return new Map();
	const l = await b.consultar(`SELECT CODIGO, DESCRICAO, TIPO, ATIVO, GRUPO, ORIGEM, CUSTO_MEDIO, ULT_CUSTO, CONTR_LOTE_SERIE, BLOQ_RECALC
		FROM ${b.PUB()}.cad_prod WHERE CODIGO IN (:lista)`, { lista }, t);
	return new Map(l.map((p) => [num(p.CODIGO), p]));
}

async function servicos(codigos, t = null) {
	const lista = [...new Set(codigos.map(num).filter(Boolean))];
	if (!lista.length) return new Map();
	const l = await b.consultar(`SELECT * FROM ${b.PUB()}.cad_serv WHERE CODIGO IN (:lista)`, { lista }, t);
	return new Map(l.map((s) => [num(s.CODIGO), s]));
}

/** Notas (origem da devolução e referenciadas) com o tipo da transação delas. */
async function notas(codigos, t = null) {
	const lista = [...new Set(codigos.map(num).filter(Boolean))];
	if (!lista.length) return new Map();
	const l = await b.consultar(`SELECT n.CODIGO, n.FILIAL, n.SERIE, n.NUMERO_NF, n.CLI_FOR, n.CODIGO_CLI_FOR, n.CANCELADA, n.TRANSACAO, n.TOTAL_NF,
		n.DEVOLVIDA, TRIM(s.NOME) AS SERIE_NOME,
		(SELECT t.ENT_SAI FROM ${b.PRI()}.transacoes t WHERE t.CODIGO = n.TRANSACAO ORDER BY (t.FILIAL = n.FILIAL) DESC LIMIT 1) AS ENT_SAI
		FROM ${b.PRI()}.cad_nf n LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = n.SERIE WHERE n.CODIGO IN (:lista)`, { lista }, t);
	return new Map(l.map((n) => [num(n.CODIGO), n]));
}

async function moeda(id, t = null) {
	return num(id) ? primeira(`SELECT ID, DESCRICAO, ATIVO FROM ${b.PRI()}.moedas WHERE ID = :id`, { id }, t).catch(() => null) : null;
}

async function plano(codigo, t = null) {
	return primeira(`SELECT CODIGO, NOME, ATIVO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :codigo`, { codigo }, t).catch(() => null);
}

module.exports = { transacao, serie, empresa, parametros, destinatario, forma, produtos, servicos, notas, moeda, plano };
