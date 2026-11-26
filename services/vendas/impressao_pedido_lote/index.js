/*
 * Venda e Faturamento > Vendas > Impressão de pedidos em lote (SAX desktop: _Shared/u_impressaoPedidoLote.pas,
 * Tfrm_impressaoPedidoLote; permissões de imprimir do registro, 017.09 e 019.08).
 *   tabelas.js    situações, tipos, canais de integração e modelos de impressão
 *   regras.js     leitura dos filtros, da lista de pedidos e das opções da impressão (funções puras)
 *   catalogo.js   filtro avançado e colunas da grid
 *   consulta.js   estrutura do banco, visibilidade, listagem e dados dos relatórios do lote
 *   impressao.js  HTML da configuração de impressão (serviço do SAX) e a marcação dos pedidos como impressos
 * Os relatórios FastReport próprios do cliente ligados à tela (relatorio_formularios) continuam no desktop.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const impressao = require('./impressao');

module.exports = {
	tabelas, regras, catalogo, estrutura: consulta.estrutura, listar: consulta.listar, opcoes: consulta.opcoes, visiveis: consulta.visiveis,
	dadosImpressao: consulta.dadosImpressao, htmlDosPedidos: impressao.htmlDosPedidos, marcar: impressao.marcar,
};
