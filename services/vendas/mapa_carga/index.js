/*
 * Venda e Faturamento > Vendas > Mapa de carga (SAX desktop: VENDAS/MapaCarga.pas, CadMapaCarga.pas e RelMapaCarga.pas,
 * permissão 356 - Mapas de entrega).
 *   tabelas.js   situações do mapa e do pedido, o que cada situação permite, modelos de impressão e do relatório
 *   regras.js    conferência dos dados, dos filtros e das opções (funções puras)
 *   catalogo.js  filtro avançado e colunas da grid
 *   consulta.js  estrutura, parâmetros, listagem, mapa completo, busca de pedidos, veículos, impressão e relatório
 *   gravacao.js  gravar (mapa + pedidos na ordem de entrega), mudar a situação e excluir (transação)
 * A separação de caixas (u_separarCaixas) continua no desktop: o parâmetro está desligado em todos os bancos.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo, estrutura: consulta.estrutura, opcoes: consulta.opcoes, listar: consulta.listar, ler: consulta.ler,
	pedidosDisponiveis: consulta.pedidosDisponiveis, veiculos: consulta.veiculos, impressao: consulta.impressao, relatorio: consulta.relatorio,
	gravar: gravacao.gravar, mudarSituacao: gravacao.mudarSituacao, excluir: gravacao.excluir,
};
