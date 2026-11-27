/*
 * Venda e Faturamento > Integração Correios > Pré-Lista de Postagem de Objetos (SAX desktop:
 * _Shared/forms_consulta/uFrmConsultaPLP.pas, TFrmConsultaPLP, com o cadastro uFrmCadastroPLP e o filtro u_filtroPLP).
 *   tabelas.js   permissão (433.20), situações e limites
 *   regras.js    filtros, situação da pré-lista e conferência das etiquetas (puras)
 *   consulta.js  lista, pré-lista com as etiquetas, etiquetas disponíveis e o XML do PLP
 *   gravacao.js  salvar (nova/alterar), excluir e retirar etiquetas da integração, em transação
 * Fechar a pré-lista nos Correios e pedir o XML (SIGEP Web) continuam no SAX desktop.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { tabelas, regras, consulta, gravacao };
