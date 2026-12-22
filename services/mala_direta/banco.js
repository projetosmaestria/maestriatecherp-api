/*
 * Acesso ao banco das malas diretas: os nomes dos bancos da empresa (sempre por função, nunca no topo do arquivo) e a
 * consulta com parâmetros.
 */
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const numero = (v) => Number(v) || 0;
/** Data do banco em aaaa-mm-dd ('' quando vazia ou 30/12/1899, o vazio do desktop). */
const dataIso = (col) => `IF(${col} IS NULL OR ${col} < '1900-01-02', '', DATE_FORMAT(${col}, '%Y-%m-%d'))`;

module.exports = { PUB, PRI, FIN, consultar, numero, dataIso };
