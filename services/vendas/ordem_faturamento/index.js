/*
 * Vendas > Ordem de Faturamento (SAX desktop: VENDAS/OrdensFatur.pas, CadOrdemFaturPed.pas e RelOrdemFatur.pas;
 * permissão 330). Agrupa contratos/pedidos (ou parcelas recebidas) de uma empresa para faturar de uma vez, com a
 * transação, a série e o plano de contas das notas. Levantamento e decisões em docs/ordem_faturamento/01_levantamento.md.
 *   regras.js     leitura e conferência do formulário (sem banco)
 *   catalogo.js   expressões SQL, filtro avançado e colunas da grid
 *   consulta.js   listagem, ordem completa, opções do cadastro, seleção de pedidos e buscas auxiliares
 *   gravacao.js   incluir/alterar (numa transação, com a seleção conferida de novo) e excluir (só sem faturamentos)
 *   relatorio.js  dados do Visualizar/imprimir (por pedido ou por produto)
 * Faturar, estornar e cancelar a ordem ficam no SAX desktop nesta etapa (geram e excluem notas, estoque e financeiro).
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const relatorio = require('./relatorio');

module.exports = {
	regras, catalogo, ErroOrdem: regras.ErroOrdem,
	listar: consulta.listar, ler: consulta.lerOuFalhar, opcoes: consulta.opcoes, pedidosDisponiveis: consulta.pedidosDisponiveis,
	lotes: consulta.lotes, itensServico: consulta.itensServico, itensNbs: consulta.itensNbs, tributacoes: consulta.tributacoes,
	empresas: consulta.empresas,
	salvar: gravacao.salvar, excluir: gravacao.excluir,
	relatorio: relatorio.gerar,
};
