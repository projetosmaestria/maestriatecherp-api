/*
 * Vendas > Ordem de Faturamento (SAX desktop: VENDAS/OrdensFatur.pas, CadOrdemFaturPed.pas e RelOrdemFatur.pas;
 * permissão 330). Agrupa contratos/pedidos (ou parcelas recebidas) de uma empresa para faturar de uma vez, com a
 * transação, a série e o plano de contas das notas. Levantamento e decisões em docs/ordem_faturamento/01_levantamento.md.
 *   regras.js     leitura e conferência do formulário (sem banco)
 *   catalogo.js   expressões SQL, filtro avançado e colunas da grid
 *   consulta.js   listagem, ordem completa, opções do cadastro, seleção de pedidos e buscas auxiliares
 *   gravacao.js   incluir/alterar (numa transação, com a seleção conferida de novo) e excluir (só sem faturamentos)
 *   relatorio.js  dados do Visualizar/imprimir (por pedido ou por produto)
 *   faturar.js    prévia, faturar (e faturar os pendentes) em segundo plano pelo núcleo do faturar pedido e andamento
 *   faturar_regras.js  regras puras do faturar (escopo, ordem das notas, desconto da ordem, parcela do contrato)
 *   estornar.js   estorno nota a nota pela exclusão do Gerenciador de faturamentos, em segundo plano
 *   recebimentos.js  ordem de recebimentos: uma nota por título recebido, ligado à nota (decisões R1–R4)
 *   cancelar.js   cancelar a ordem (330.08): prévia e cancelamento nota a nota em segundo plano pelo serviço único
 *                 services/financeiro/faturamento_cancelamento.js (decisões C1–C5)
 * Faturar e estornar: docs/ordem_faturamento/02_faturar_estornar.md; recebimentos e cancelar:
 * docs/ordem_faturamento/03_recebimentos_cancelar.md. Séries modelo 21/22 continuam no SAX desktop.
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const relatorio = require('./relatorio');

// Faturar/estornar carregados na hora: trazem o núcleo do faturar pedido e a exclusão de faturamentos (models do banco)
const faturar = () => require('./faturar');
const estornar = () => require('./estornar');
const cancelar = () => require('./cancelar');

module.exports = {
	regras, catalogo, ErroOrdem: regras.ErroOrdem,
	listar: consulta.listar, ler: consulta.lerOuFalhar, opcoes: consulta.opcoes, pedidosDisponiveis: consulta.pedidosDisponiveis,
	lotes: consulta.lotes, itensServico: consulta.itensServico, itensNbs: consulta.itensNbs, tributacoes: consulta.tributacoes,
	empresas: consulta.empresas,
	salvar: gravacao.salvar, excluir: gravacao.excluir,
	relatorio: relatorio.gerar,
	previaFaturar: (...a) => faturar().previa(...a), faturar: (...a) => faturar().iniciar(...a),
	andamento: (...a) => faturar().andamento(...a), estornar: (...a) => estornar().iniciar(...a),
	previaCancelar: (...a) => cancelar().previa(...a), cancelar: (...a) => cancelar().iniciar(...a),
};
