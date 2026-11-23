const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Acesso ao banco das ocorrências de entrega (OCOREN). Toda consulta usa o nome completo da tabela
 * (`${prefixo}_principal.tabela`) e roda na transação recebida. Separado para os testes trocarem por um banco falso.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const conexao = (transaction) => (transaction && transaction.sequelize) || db_principal;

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

function emTransacao(rotina) {
	return db_principal.transaction((t) => rotina(t));
}

const p2 = (n) => String(n).padStart(2, '0');
/** Data e hora local da API (como o desktop grava). */
function agora() {
	const d = new Date();
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

/** Erro de regra: status HTTP + mensagem para a tela (+ detalhes). */
class ErroOcoren extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

module.exports = { PRI, PUB, consultar, executar, inserir, emTransacao, agora, ErroOcoren };
