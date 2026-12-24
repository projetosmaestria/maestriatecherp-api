/*
 * Venda e Faturamento > Tributações > Regras de ICMS (SAX desktop: VENDAS/forms_consulta/u_consultaRegraIcms.pas e
 * VENDAS/CadRegraICMS.pas, permissão 034). O cálculo que usa as regras fica em services/fiscal/tributacao/regras/icms.js.
 *   tabelas.js   domínios (CST e CSOSN com o que cada um usa, regimes, MVA, bases do ST e do DIFAL, listas, origens)
 *   regras.js    conferência e normalização, conflito entre regras e prioridade (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado, colunas da grid e a ordem do cálculo
 *   consulta.js  estrutura do banco, listagem, regra completa, buscas das listas, usos e o código da regra nova
 *   gravacao.js  gravar (regra + itens + UFs + CNAEs numa transação, com a conferência de conflito) e excluir
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo, listar: consulta.listar, ler: consulta.ler, bruta: consulta.bruta, visivel: consulta.visivel, buscar: consulta.buscar, opcoesEmpresas: consulta.opcoesEmpresas,
	estrutura: consulta.estrutura, montar: gravacao.montar, gravar: gravacao.gravar, excluir: gravacao.excluir,
};
