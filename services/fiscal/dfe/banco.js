const { QueryTypes } = require('sequelize');
const db = require('../../../databases/sq_principal');

/*
 * Acesso ao banco dos documentos fiscais recebidos: sempre pela conexão do _principal, que usa o fuso de Brasília
 * (timezone -03:00): NOW() do MySQL, as datas gravadas a partir do JavaScript e as lidas ficam todas na hora local,
 * como o desktop grava (DATA_ULTIMA_CONSULTA_NSU_NFE, DATA_BLOQUEIO_NSU_NFE...). As tabelas vão com o nome completo.
 */

const conexao = (t) => (t && t.sequelize) || db;

function consultar(sql, replacements = {}, transaction = null) {
	return conexao(transaction).query(sql, { replacements, type: QueryTypes.SELECT, transaction: transaction || undefined });
}

async function executar(sql, replacements = {}, transaction = null) {
	const [, meta] = await conexao(transaction).query(sql, { replacements, transaction: transaction || undefined });
	if (meta && meta.affectedRows !== undefined) return meta.affectedRows;
	return typeof meta === 'number' ? meta : 0;
}

async function inserir(sql, replacements = {}, transaction = null) {
	const [id] = await conexao(transaction).query(sql, { replacements, type: QueryTypes.INSERT, transaction: transaction || undefined });
	return id;
}

function emTransacao(transaction, rotina) {
	return transaction ? rotina(transaction) : db.transaction((t) => rotina(t));
}

module.exports = { consultar, executar, inserir, emTransacao, escape: (v) => db.escape(v) };
