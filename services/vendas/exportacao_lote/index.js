/*
 * Venda e Faturamento > Faturamento > Exportação em Lote (SAX desktop: VENDAS/ExportarNFe.pas, TForm_ExportarNFe).
 *   tabelas.js     permissão, documentos, tipos, origens, modelos, formatos e limites
 *   regras.js      filtros, condições das listas, nomes dos arquivos e título do e-mail (puras)
 *   consulta.js    opções e as listas de faturamentos, CT-e e MDF-e
 *   exportacao.js  arquivos de cada documento (XML do banco ou DANFE), .zip, marcação "exportado" e e-mail
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const exportacao = require('./exportacao');

module.exports = { tabelas, regras, consulta, exportacao };
