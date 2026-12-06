/*
 * Financeiro > Cenários (SAX desktop: FINANCEIRO/forms_consulta/u_consultacenario.pas, forms_cadastro/u_cadastrocenario.pas,
 * forms_consulta/u_consultaprevisao.pas e controller/uPrevisaoCenario.pas; permissão 168). Levantamento e decisões em
 * docs/cenarios/01_levantamento.md.
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem, cenário com a previsão mensal e resumo da prévia
 *   gravacao.js  incluir/duplicar, alterar, lançar a previsão, atualizar contas, remover conta e excluir
 * O teto de gastos dos títulos a pagar lê os cenários em services/financeiro/teto_gastos.js.
 */
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	catalogo, ErroCenario: gravacao.ErroCenario,
	listar: consulta.listar, ler: consulta.ler, resumo: consulta.resumo, cabecalho: consulta.cabecalho,
	incluir: gravacao.incluir, alterar: gravacao.alterar, gravarPrevisao: gravacao.gravarPrevisao,
	atualizarContas: gravacao.atualizarContas, removerConta: gravacao.removerConta, excluir: gravacao.excluir,
};
