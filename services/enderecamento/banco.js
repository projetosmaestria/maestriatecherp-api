const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Acesso ao banco do endereçamento (Endereços, Áreas e Setores de endereçamento, produtos do endereço e reposição),
 * todas as tabelas em ${prefixo}_principal. SQL escrito à mão, com os bancos qualificados (o produto e o usuário ficam
 * no _publico). Os testes (test/compra/enderecamento*.test.js) trocam este módulo por um banco falso.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.UPDATE, transaction });
/** INSERT: devolve o código gerado. */
async function inserir(sql, replacements = {}, transaction) {
	const [id] = await principal.query(sql, { replacements, type: QueryTypes.INSERT, transaction });
	return Number(id);
}
/** Transação gerenciada: fn(transaction); erro dentro desfaz tudo. */
const transacao = (fn) => principal.transaction(fn);
const escapar = (v) => principal.escape(v);

module.exports = { PRI, PUB, consultar, executar, inserir, transacao, escapar };
