/*
 * Vendas > Regras Comissão Marketplace (SAX desktop: uFrmConsultaRegraComissaoMarketplace e
 * uFrmCadastroRegraComissaoMarketplace, permissão 695). Não é a "Regras de comissão" (360), que é outra tela.
 *   tabelas.js   constantes: tipos, aplicações, dimensões (listas filhas), permissões, ordem do cálculo
 *   regras.js    normalização e conferência do que a tela manda, prioridade, vigência, condições da busca (puras)
 *   consulta.js  estrutura do banco, lista com o resumo das aplicações, regra completa, busca de itens, uso
 *   gravacao.js  gravar (regra + listas numa transação) e excluir a regra sem comissões calculadas
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { tabelas, regras, consulta, gravacao };
