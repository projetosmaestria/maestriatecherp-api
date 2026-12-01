/*
 * Venda e Faturamento > Produtos > Alteração dinâmica de produtos (TForm_AlteraGrupoProd, _Shared/AlteraGrupoProd.pas):
 * troca, em vários produtos de uma vez, grupo, subgrupo, categoria, marca, modelo, NCM, situação, compra automática,
 * um componente da estrutura, a descrição (por um modelo com variáveis da grade) e o cross-docking/IDs da Precode;
 * gera as pendências das integrações e as pendências manuais do Xkey Marketplace e da Precode.
 */
const catalogo = require('./catalogo');
const regras = require('./regras');
const consulta = require('./consulta');
const { analisar } = require('./analise');
const { efetivar, pendencias } = require('./gravacao');

module.exports = { catalogo, regras, consulta, analisar, efetivar, pendencias, listar: consulta.listar, opcoes: consulta.opcoes };
