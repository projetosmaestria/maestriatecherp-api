/*
 * Financeiro > Pagamentos > Solicitação de viagem (SAX desktop: _Shared/SolicitacaoViagem.pas, CadSolicitacaoViagem.pas
 * e MotivoRejeicaoSolicitacaoViagem.pas; permissão 201). Levantamento e decisões em docs/solicitacao_viagem/01_levantamento.md.
 *   regras.js    leitura e conferência do formulário, total das despesas e textos do adiantamento (sem banco)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem com resumo, solicitação com as despesas, despesas ativas e empresas
 *   gravacao.js  incluir/alterar, aprovar (com o pagamento do adiantamento), rejeitar, estornar e excluir
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	regras, catalogo, ErroViagem: gravacao.ErroViagem,
	listar: consulta.listar, ler: consulta.ler, despesas: consulta.despesas, empresas: consulta.empresas,
	salvar: gravacao.salvar, aprovar: gravacao.aprovar, rejeitar: gravacao.rejeitar, estornar: gravacao.estornar, excluir: gravacao.excluir,
};
