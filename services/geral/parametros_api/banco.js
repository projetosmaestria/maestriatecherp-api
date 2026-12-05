const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Acesso ao banco dos Parâmetros da API: nomes completos das tabelas (`${prefixo}_principal.tabela`) e, quando há
 * transação, a conexão dela.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const banco = (nome) => (nome === 'publico' ? PUB() : PRI());

const conexao = (t) => (t && t.sequelize) || db_principal;

function consultar(sql, replacements = {}, t = null) {
	return conexao(t).query(sql, { replacements, type: QueryTypes.SELECT, transaction: t || undefined });
}

async function executar(sql, replacements = {}, t = null) {
	const [, meta] = await conexao(t).query(sql, { replacements, transaction: t || undefined });
	if (meta && meta.affectedRows !== undefined) return meta.affectedRows;
	return typeof meta === 'number' ? meta : 0;
}

async function inserir(sql, replacements = {}, t = null) {
	const [id] = await conexao(t).query(sql, { replacements, type: QueryTypes.INSERT, transaction: t || undefined });
	return id;
}

const emTransacao = (rotina) => db_principal.transaction((t) => rotina(t));

module.exports = { PRI, PUB, banco, consultar, executar, inserir, emTransacao };
