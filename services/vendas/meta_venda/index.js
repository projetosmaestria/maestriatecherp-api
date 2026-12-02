/*
 * Venda e Faturamento > Cadastros > Metas de vendas (SAX desktop: u_consultaMetasVendas e u_cadastroMetasVendas,
 * permissão 393). O Dashboard de vendedores lê as mesmas tabelas pela API /metas, que não muda.
 *   regras.js    conferência e normalização, sobreposição de períodos (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem com os totais, meta completa, buscas das listas e as metas sobrepostas
 *   gravacao.js  gravar (meta + listas numa transação), ativar/inativar e excluir
 *   dashboard.js Dashboard de metas (393.06): realizado por vendedor e departamento, série diária e as notas
 *                (regras puras em dashboard_regras.js)
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const dashboard = require('./dashboard');
const dashboardRegras = require('./dashboard_regras');

module.exports = {
	regras, catalogo, listar: consulta.listar, ler: consulta.ler, buscar: consulta.buscar, opcoesEmpresas: consulta.opcoesEmpresas,
	gravar: gravacao.gravar, alterarSituacao: gravacao.alterarSituacao, excluir: gravacao.excluir,
	dashboard, dashboardRegras,
};
