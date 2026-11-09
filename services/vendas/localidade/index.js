/*
 * Venda e Faturamento > Cadastros > Localidades (SAX desktop: _Shared/Localidades.pas e CadLocalidade.pas, permissão 369):
 * os municípios (publico.municipios) com o código IBGE usado nos endereços, nas notas e nas regras de ISS.
 *   regras.js    código IBGE, conferência e o plano da conferência com o IBGE (funções puras)
 *   ibge.js      lista oficial de municípios do IBGE (internet, em memória por 24h)
 *   catalogo.js  expressões SQL, filtro avançado, colunas da grid e as tabelas de uso
 *   consulta.js  estrutura do banco, listagem, estados e localidade com o uso
 *   gravacao.js  gravar, excluir e aplicar a conferência
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const ibge = require('./ibge');

module.exports = {
	regras, catalogo, estrutura: consulta.estrutura, listar: consulta.listar, estados: consulta.estados, ler: consulta.ler,
	buscarIbge: ibge.buscar, gravar: gravacao.gravar, excluir: gravacao.excluir,
	previaConferencia: gravacao.previaConferencia, aplicarConferencia: gravacao.aplicarConferencia,
};
