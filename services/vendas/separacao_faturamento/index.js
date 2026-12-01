/*
 * Venda e Faturamento > Faturamento > Separação de Faturamento (SAX desktop: VENDAS/SeparacaoFatur.pas,
 * TForm_SeparacaoFatur, com a separação dos produtos VENDAS/SeparFatur.pas, TForm_SeparFatur).
 *   tabelas.js   permissão (370), situações da expedição e da separação, tipos e limites
 *   regras.js    filtros, conversão de unidade, situação da separação e o plano da separação (puras)
 *   consulta.js  opções, lista, detalhe (abas, itens e expedições)
 *   gravacao.js  separar e estornar a situação da expedição, em transação
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { tabelas, regras, consulta, gravacao };
