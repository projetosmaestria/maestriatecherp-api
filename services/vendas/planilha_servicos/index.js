/*
 * Venda e Faturamento > Utilitários > Importação Planilha de Serviços (SAX desktop:
 * _Shared/forms_consulta/uFrmConsultaImportacaoPlanilhaServicos.pas e _Shared/uFrmImportacaoPlanilhaServicos.pas).
 * A planilha é lida no front (PHP); a API recebe as linhas.
 *   tabelas.js   permissões, situações, colunas da planilha e valores dos pedidos gerados
 *   regras.js    linhas, cabeçalho, situação, bloqueios das ações e o cálculo dos tributos do pedido (puras)
 *   analise.js   confronto da planilha com o SAX (pedido já importado, serviço, cliente, centro de custo, projeto, IBGE)
 *   consulta.js  opções, lista, detalhe com pedidos e itens, estado para as ações
 *   gravacao.js  importar, alterar o cabeçalho e excluir (com os pedidos), em transação
 *   pedidos.js   gerar os pedidos, recalcular os tributos e formar o lote de faturamento, em transação
 * O relatório (FastReport) continua no SAX desktop.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const analise = require('./analise');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const pedidos = require('./pedidos');

module.exports = { tabelas, regras, analise, consulta, gravacao, pedidos };
