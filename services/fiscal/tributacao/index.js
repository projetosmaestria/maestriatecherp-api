/*
 * Serviço de tributação (README.md desta pasta). Ponto de entrada:
 *
 *   const tributacao = require('../../services/fiscal/tributacao');
 *   const r = await tributacao.calcular(req.body, { req });             // POST /fiscal/impostos
 *   const antigo = await tributacao.pedidoAntigo.calcular(req.body, { req }); // /pedido/imposto (formato do Delphi)
 */
const { calcular, validarEntrada } = require('./calcular');
const { ErroCalculo } = require('./contexto');
const pedidoAntigo = require('./pedido_antigo');

module.exports = { calcular, validarEntrada, ErroCalculo, pedidoAntigo };
