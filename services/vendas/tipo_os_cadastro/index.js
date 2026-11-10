/*
 * Venda e Faturamento > Cadastros > Tipos de OS (SAX desktop: VENDAS/TiposOS.pas e CadTipoOS.pas, permissão 058).
 * A rota antiga /tipo_os (busca usada nos pedidos e nas OS) continua como estava.
 *   regras.js    conferência e numeração da lista de status (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem, tipo com a lista de status e o uso, busca de status
 *   gravacao.js  gravar e excluir
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { regras, catalogo, listar: consulta.listar, ler: consulta.ler, buscarStatus: consulta.buscarStatus, gravar: gravacao.gravar, excluir: gravacao.excluir };
