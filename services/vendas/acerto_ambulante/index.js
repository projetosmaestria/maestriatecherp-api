/*
 * Vendas > Acerto de Venda Ambulante (SAX desktop: VENDAS/AcertoVendaAmbulante e CompAcertoVendaAmbulante).
 *   tabelas.js   situações do acerto e sinais das despesas
 *   regras.js    filtros, cálculo (contagem, quantidade vendida, totais e saldo final) e o que cada situação permite
 *   catalogo.js  colunas da grid
 *   consulta.js  opções, produtos do setor com o preço da tabela padrão, lista e acerto completo
 *   gravacao.js  gravar, finalizar, estornar e excluir
 * O faturamento do acerto continua pela nota fiscal do desktop (botão do acerto de venda ambulante na NF).
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { tabelas, regras, catalogo, consulta, gravacao };
