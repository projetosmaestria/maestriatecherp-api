/*
 * Venda e Faturamento > Faturamento > Expedição (SAX desktop: VENDAS/Expedicoes.pas, CadExpedicao.pas,
 * ExpedicoesPendentes.pas e RelExpedicoes.pas, permissão 356 - Mapas de entrega).
 *   tabelas.js   permissões, situações, o que cada situação permite, tipos de transação e integrações avisadas
 *   regras.js    conferência dos dados, dos filtros, do pedido de entrega e as situações da nota (funções puras)
 *   catalogo.js  filtro avançado e colunas da grid
 *   consulta.js  estrutura, parâmetros, opções, listagem, expedição completa, busca de notas, veículos, entrega,
 *                impressão/roteirização e relatório
 *   gravacao.js  gravar (expedição + notas na ordem de entrega) e excluir (transação)
 *   entrega.js   entregar (rastreio, integrações, quantidades expedidas e estoque) e voltar a aguardar
 * Continuam no SAX desktop: separar caixas, separar volumes, Skyhub e os relatórios
 * personalizados (FastReport). A tela antiga general/expedition (entregas do responsável, API /expedicao) não muda.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const entrega = require('./entrega');

module.exports = {
	tabelas, regras, catalogo, estrutura: consulta.estrutura, opcoes: consulta.opcoes, listar: consulta.listar, ler: consulta.ler,
	notasDisponiveis: consulta.notasDisponiveis, veiculos: consulta.veiculos, entregaPrevia: consulta.entrega, impressao: consulta.impressao, canhotos: consulta.canhotos,
	relatorio: consulta.relatorio, gravar: gravacao.gravar, excluir: gravacao.excluir, entregar: entrega.entregar, aguardar: entrega.aguardar,
};
