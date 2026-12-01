const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Acesso do serviço de impostos ao banco: SOMENTE LEITURA. As funções de regra recebem um objeto `db` (injeção de dependência):
 *   { consultar(sql, replacements) -> linhas, publico: 'prefixo_publico', principal: 'prefixo_principal' }
 * Na API ele vem de `dbDaEmpresa()` (empresa da requisição, conexão da transação se houver); em scripts e testes pode ser
 * montado direto (ver scripts/impostos_validar_regras.js), sem depender do contexto da requisição.
 */

function dbDaEmpresa(transaction = null) {
	const conexao = (transaction && transaction.sequelize) || db_principal;
	return {
		publico: bancoEmpresa.banco('publico'),
		principal: bancoEmpresa.banco('principal'),
		consultar: (sql, replacements = {}) => conexao.query(sql, { replacements, type: QueryTypes.SELECT, transaction: transaction || undefined }),
	};
}

module.exports = { dbDaEmpresa };
