const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');

/* Acesso ao banco da importação do XML: sempre com o nome completo da tabela, para valer na transação da nota. */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { replacements, transaction });
const inserir = async (sql, replacements, transaction) => (await db_principal.query(sql, { type: QueryTypes.INSERT, replacements, transaction }))[0];

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const maiuscula = (v) => texto(v).toUpperCase();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
/** Valor com a precisão que a coluna guarda. */
const casas = (v, n) => Math.round((num(v) + Number.EPSILON) * 10 ** n) / 10 ** n;

module.exports = { db_principal, PRI, PUB, consultar, executar, inserir, num, texto, maiuscula, digitos, casas };
