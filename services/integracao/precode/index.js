/*
 * Integração Precode no SAX Web (SAX desktop: _Shared/uIntegracaoPrecode.pas e as telas da Integração Precode do menu
 * de Vendas).
 *   tabelas.js          permissões, meios de pagamento, caminhos da API e limites
 *   regras.js           URL, erros, SKU, leitura do produto/grade da Precode, vínculos e CSV (puras)
 *   cliente.js          cliente HTTP da API Precode (só GET; a requisição pode ser trocada nos testes)
 *   empresas.js         empresas com a integração ativa e a configuração delas
 *   transportadoras.js  transportadoras da Precode × fornecedores do SAX
 *   meios_pagamento.js  meios de pagamento da Precode × tipos de recebimento
 *   produtos.js         produtos da Precode (saldo e preço) ligados ou não ao SAX
 *   exportacao.js       planilha de produtos para a Precode
 *   importacao.js       produto/grade da Precode cadastrado no SAX, com vínculos, custo e fotos
 *   etiquetas.js        etiquetas de expedição da Precode dos faturamentos
 *   vinculos.js         configuração Precode do produto e da grade por empresa
 * A sincronização (pedidos, estoque, preços, notas) continua no SAX desktop.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const { criarCliente } = require('./cliente');
const empresas = require('./empresas');
const transportadoras = require('./transportadoras');
const meiosPagamento = require('./meios_pagamento');
const produtos = require('./produtos');
const exportacao = require('./exportacao');
const importacao = require('./importacao');
const etiquetas = require('./etiquetas');
const vinculos = require('./vinculos');

module.exports = { tabelas, regras, criarCliente, empresas, transportadoras, meiosPagamento, produtos, exportacao, importacao, etiquetas, vinculos };
