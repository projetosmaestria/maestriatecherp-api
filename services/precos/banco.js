const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Acesso ao banco do serviço de preços. Toda consulta usa o nome completo da tabela (banco_publico.tabela) e roda
 * na conexão da transação recebida (a mesma de quem chama: principal ou público, o servidor é o mesmo), para a
 * gravação de preço entrar na transação da tela/rotina que chamou.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const XLOG = () => bancoEmpresa.banco('xlog');

const conexao = (transaction) => (transaction && transaction.sequelize) || db_principal;

/** SELECT: devolve as linhas. */
function consultar(sql, replacements = {}, transaction = null) {
	return conexao(transaction).query(sql, { replacements, type: QueryTypes.SELECT, transaction: transaction || undefined });
}

/** UPDATE/DELETE: devolve as linhas afetadas. */
async function executar(sql, replacements = {}, transaction = null) {
	const [, meta] = await conexao(transaction).query(sql, { replacements, transaction: transaction || undefined });
	return meta && meta.affectedRows !== undefined ? meta.affectedRows : 0;
}

/** INSERT: devolve o código gerado. */
async function inserir(sql, replacements = {}, transaction = null) {
	const [id] = await conexao(transaction).query(sql, { replacements, type: QueryTypes.INSERT, transaction: transaction || undefined });
	return id;
}

/** Transação própria quando quem chama não mandou uma. */
function emTransacao(transaction, rotina) {
	return transaction ? rotina(transaction) : db_principal.transaction((t) => rotina(t));
}

const cacheColunas = bancoEmpresa.porEmpresa(() => ({}));
/** Colunas existentes de uma tabela (bases antigas podem não ter alguma). */
async function colunas(bancoNome, tabela, transaction = null) {
	const banco = String(bancoNome).replace(/`/g, '');
	const cache = cacheColunas();
	const chave = `${banco}.${tabela}`;
	if (!cache[chave]) {
		const linhas = await consultar('SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela', { banco, tabela }, transaction);
		cache[chave] = new Set(linhas.map((l) => String(l.c).toUpperCase()));
	}
	return cache[chave];
}

const pad2 = (n) => String(n).padStart(2, '0');
/** Data e hora local da API (como o desktop grava). */
function agora() {
	const d = new Date();
	return { data: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`, hora: `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}` };
}

module.exports = { PUB, PRI, XLOG, consultar, executar, inserir, emTransacao, colunas, agora };
