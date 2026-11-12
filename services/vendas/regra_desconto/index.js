/*
 * Venda e Faturamento > Cadastros > Regras de desconto (SAX desktop: uFrmConsultaRegraDesconto e
 * uFrmCadastroRegraDesconto, permissão 487). O desconto é aplicado pelo PDV/Venda rápida do desktop.
 *   regras.js    opções, conferência e normalização, conflito entre regras e prioridade (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado, colunas da grid e a ordem de prioridade do desktop
 *   consulta.js  listagem com o resumo de produtos, empresas e validade, regra completa e nomes dos itens das listas
 *   gravacao.js  gravar (regra + itens + empresas numa transação, com a conferência de conflito) e excluir
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	regras, catalogo, listar: consulta.listar, ler: consulta.ler, buscar: consulta.buscar, opcoesEmpresas: consulta.opcoesEmpresas,
	gravar: gravacao.gravar, excluir: gravacao.excluir,
};
