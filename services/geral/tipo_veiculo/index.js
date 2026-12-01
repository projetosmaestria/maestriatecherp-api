/*
 * Venda e Faturamento > Cadastros > Tipos de veículo (SAX desktop: _Shared/TipoVeiculo.pas e CadTipoVeiculos.pas;
 * sem permissão, como no desktop).
 *   regras.js    conferência e normalização (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado, colunas da grid e onde o tipo é usado
 *   consulta.js  listagem com o uso, tipo completo com os veículos e a conferência da coluna VALOR_KM
 *   gravacao.js  gravar (com a conferência de descrição repetida) e excluir (recusa o tipo em uso)
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { regras, catalogo, estrutura: consulta.estrutura, temValorKm: consulta.temValorKm, listar: consulta.listar, ler: consulta.ler, gravar: gravacao.gravar, excluir: gravacao.excluir };
