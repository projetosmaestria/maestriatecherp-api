const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');

/*
 * Estrutura e parâmetros da nota de débito de pagamento antecipado (scripts_banco/script_nota_debito_antecipado.sql).
 *
 *   instalado(t)            a base tem a tabela nota_debito_antecipacao? (cache de 5 minutos por empresa)
 *   temColunaTransacao()    a base tem transacoes.TIPO_NOTA_DEBITO?
 *   ler(filial, t)          { inicio, transacao, serie } da empresa (empresa_parametros; sem linha: início 2027-01-01)
 *   transacoes(filial)      transações ativas de saída para cliente marcadas como nota de débito (opções do parâmetro)
 *   series(filial)          séries de NF-e (modelo 55) da empresa (opções do parâmetro)
 *   conferirTransacao / conferirSerie   problemas do valor escolhido (vazio = ok)
 */

const CACHE_MS = 5 * 60 * 1000;
const cache = new Map();

/** Existe a coluna/tabela no banco da empresa? Guardado 5 minutos por banco. */
async function existe(nome, tabela, coluna = null, t = null) {
	const banco = String(nome).replace(/`/g, ''); // b.PRI() é o nome "vivo" (`demo_principal`), com crases
	const chave = `${banco}.${tabela}.${coluna || ''}`;
	const c = cache.get(chave);
	if (c && Date.now() - c.em < CACHE_MS) return c.v;
	const [l] = await b.consultar(coluna
		? 'SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela AND COLUMN_NAME = :coluna'
		: 'SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela', { banco, tabela, coluna }, t);
	const v = Number(l && l.n) > 0;
	cache.set(chave, { v, em: Date.now() });
	return v;
}

const instalado = (t = null) => existe(b.PRI(), 'nota_debito_antecipacao', null, t);
const temColunaTransacao = (t = null) => existe(b.PRI(), 'transacoes', 'TIPO_NOTA_DEBITO', t);
const temParametros = (t = null) => existe(b.PRI(), 'empresa_parametros', 'nota_debito_inicio', t);
const limparCache = () => cache.clear();

/** Parâmetros da empresa. Sem a estrutura ou sem linha gravada: início 2027-01-01, sem transação e sem série. */
async function ler(filial, t = null) {
	const vazio = { inicio: regras.INICIO_PADRAO, transacao: 0, serie: 0 };
	if (!(await temParametros(t))) return vazio;
	const [l] = await b.consultar(`SELECT DATE_FORMAT(nota_debito_inicio, '%Y-%m-%d') AS inicio, nota_debito_transacao AS transacao, nota_debito_serie AS serie
		FROM ${b.PRI()}.empresa_parametros WHERE empresa_id = :filial LIMIT 1`, { filial: Number(filial) || 0 }, t);
	if (!l) return vazio;
	return { inicio: regras.dataIso(l.inicio) || regras.INICIO_PADRAO, transacao: Number(l.transacao) || 0, serie: Number(l.serie) || 0 };
}

/** Transações de nota de débito da empresa (ativas, de saída para cliente, TIPO_NOTA_DEBITO = PAGAMENTO_ANTECIPADO). */
async function transacoes(filial, t = null) {
	if (!(await temColunaTransacao(t))) return [];
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.transacoes
		WHERE FILIAL = :filial AND TIPO_NOTA_DEBITO = :tipo AND ENT_SAI = 'S' AND IFNULL(ATIVA, 'S') <> 'N' ORDER BY CODIGO`,
	{ filial: Number(filial) || 0, tipo: regras.TIPO_NOTA_DEBITO }, t);
	return linhas.map((l) => ({ codigo: Number(l.codigo), nome: l.nome || '' }));
}

/** Séries de NF-e (modelo 55) da empresa. */
async function series(filial, t = null) {
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.series
		WHERE FILIAL = :filial AND TRIM(MODELO) = '55' ORDER BY NOME, CODIGO`, { filial: Number(filial) || 0 }, t);
	return linhas.map((l) => ({ codigo: Number(l.codigo), nome: l.nome || '' }));
}

/** Problemas da transação escolhida para a empresa (vazio = ok). */
async function conferirTransacao(codigo, filial, t = null) {
	const c = Number(codigo) || 0;
	if (!c) return [];
	if (!(await temColunaTransacao(t))) return ['esta base ainda não tem a marcação de transação de nota de débito (peça ao suporte para aplicar o script do banco).'];
	const [tr] = await b.consultar(`SELECT CODIGO, TRIM(NOME) AS NOME, TIPO_NOTA_DEBITO, ENT_SAI, CLI_FOR, ATIVA, TRIBUT FROM ${b.PRI()}.transacoes WHERE FILIAL = :filial AND CODIGO = :c`,
		{ filial: Number(filial) || 0, c }, t);
	if (!tr) return [`a transação ${c} não existe na empresa ${filial}.`];
	if (!regras.ehTransacaoNotaDebito(tr)) return [`a transação ${c} - ${tr.NOME} não está marcada como "Nota de débito de pagamento antecipado" (Cadastros > Transações > Configuração).`];
	if (regras.texto(tr.ENT_SAI).toUpperCase() !== 'S' || regras.texto(tr.CLI_FOR).toUpperCase() === 'F') return [`a transação ${c} - ${tr.NOME} precisa ser de saída para cliente.`];
	if (regras.texto(tr.ATIVA).toUpperCase() === 'N') return [`a transação ${c} - ${tr.NOME} está inativa.`];
	if (regras.texto(tr.TRIBUT).toUpperCase() === 'N') {
		return [`a transação ${c} - ${tr.NOME} está sem "Calcular tributos" (Cadastros > Transações > Tributos): ligue-o para a nota de débito levar o IBS/CBS.`];
	}
	return [];
}

/** Problemas da série escolhida para a empresa (vazio = ok). */
async function conferirSerie(codigo, filial, t = null) {
	const c = Number(codigo) || 0;
	if (!c) return [];
	const [s] = await b.consultar(`SELECT CODIGO, TRIM(NOME) AS NOME, FILIAL, TRIM(MODELO) AS MODELO FROM ${b.PRI()}.series WHERE CODIGO = :c`, { c }, t);
	if (!s) return [`a série ${c} não existe.`];
	if (Number(s.FILIAL) && Number(s.FILIAL) !== Number(filial)) return [`a série ${s.NOME} é de outra empresa.`];
	if (s.MODELO !== '55') return [`a série ${s.NOME} não é de NF-e (modelo 55).`];
	return [];
}

module.exports = { instalado, temColunaTransacao, temParametros, limparCache, ler, transacoes, series, conferirTransacao, conferirSerie };
