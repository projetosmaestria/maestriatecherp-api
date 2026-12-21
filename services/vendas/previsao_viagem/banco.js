const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Acesso ao banco da previsão de viagem: a mesma conexão da gravação do orçamento (sq_principal) e, quando recebe a
 * transação, a dela. Nomes completos das tabelas (`${prefixo}_principal.tabela`).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const conexao = (t) => (t && t.sequelize) || db_principal;

function consultar(sql, replacements = {}, t = null) {
	return conexao(t).query(sql, { replacements, type: QueryTypes.SELECT, transaction: t || undefined });
}
async function executar(sql, replacements = {}, t = null) {
	const [, meta] = await conexao(t).query(sql, { replacements, transaction: t || undefined });
	return meta && meta.affectedRows !== undefined ? meta.affectedRows : 0;
}
async function inserir(sql, replacements = {}, t = null) {
	const [id] = await conexao(t).query(sql, { replacements, type: QueryTypes.INSERT, transaction: t || undefined });
	return id;
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const p2 = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	return { data: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}` };
}

module.exports = { PRI, PUB, FIN, consultar, executar, inserir, r2, moeda, agora };
