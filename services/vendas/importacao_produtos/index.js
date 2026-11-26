/*
 * Venda e Faturamento > Utilitários > Importação de Produtos (SAX desktop: _Shared/uFrmImportarProdutos.pas,
 * TFrmImportarProdutos). A planilha é lida no front (PHP); a API recebe as linhas.
 *   tabelas.js   permissões, colunas da planilha modelo e tipos de produto
 *   regras.js    leitura e validação das linhas, NCM e números (puras)
 *   analise.js   confronto com os cadastros: prévia do que será importado e criado
 *   gravacao.js  importação em transação (grupos, subgrupos, marcas, unidades e produtos)
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const analise = require('./analise');
const gravacao = require('./gravacao');

module.exports = { tabelas, regras, analise, gravacao };
