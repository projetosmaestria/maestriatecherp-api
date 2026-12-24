/*
 * Venda e Faturamento > Tributações > Regras de IBS e CBS (SAX desktop: VENDAS/forms_consulta/uFrmConsultaRegraIBSCBS.pas,
 * _Shared/forms_cadastro/uFrmCadastroRegraIBSCBS.pas e _Shared/entidade/uRegraIBSCBS.pas, permissão 716). O cálculo que
 * usa as regras fica em services/fiscal/tributacao/regras/ibscbs.js.
 *   tabelas.js   domínios (documentos, regimes, aplicações, listas, tipos de produto, origens, tributos)
 *   regras.js    conferência e normalização, alíquota efetiva, conflito entre regras e prioridade (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado, colunas da grid e a ordem do cálculo
 *   consulta.js  listagem, regra completa, buscas das listas, o que o banco aceita (contexto) e usos da regra
 *   gravacao.js  gravar (regra + listas numa transação, com a conferência de conflito) e excluir
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo, listar: consulta.listar, ler: consulta.ler, bruta: consulta.bruta, visivel: consulta.visivel, buscar: consulta.buscar, opcoesEmpresas: consulta.opcoesEmpresas,
	contexto: consulta.contexto, montar: gravacao.montar, gravar: gravacao.gravar, excluir: gravacao.excluir,
};
