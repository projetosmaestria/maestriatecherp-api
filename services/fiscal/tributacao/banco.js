const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Acesso ao banco do serviço de tributação. Só leitura (o cálculo não grava). Toda consulta usa o nome completo da
 * tabela (`${PUB()}.regras_icms`) e roda na conexão da transação recebida, quando houver (mesmo servidor).
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const FIN = () => bancoEmpresa.banco('financeiro');

const conexao = (transaction) => (transaction && transaction.sequelize) || db_principal;

/** SELECT: devolve as linhas. */
function consultar(sql, replacements = {}, transaction = null) {
	return conexao(transaction).query(sql, { replacements, type: QueryTypes.SELECT, transaction: transaction || undefined });
}

/** SELECT de uma linha (ou null). */
async function primeira(sql, replacements = {}, transaction = null) {
	const linhas = await consultar(sql, replacements, transaction);
	return linhas[0] || null;
}

module.exports = { PUB, PRI, FIN, consultar, primeira };
