/*
 * Venda e Faturamento > Tributações > Regras de PIS/COFINS do CT-e (SAX desktop: VENDAS/forms_consulta/
 * uFrmConsultaRegraPISCOFINSCTe e _Shared/forms_cadastro/uFrmCadastroRegraPISCOFINSCTe, permissão 713). O CT-e do
 * desktop escolhe a regra em TRegraPISCOFINSCTe.Create(empresa, emitente, destinatário, UF de término).
 *   tabelas.js   domínios (origem, regime, tipo de empresa, pessoa, sim/não, UFs) e as condições
 *   regras.js    conferência e normalização e o conflito entre regras (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem, regra completa, uso nos conhecimentos e o código da regra nova
 *   gravacao.js  gravar (regra + UFs numa transação, com a conferência de conflito) e excluir
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo, listar: consulta.listar, ler: consulta.ler, bruta: consulta.bruta, visivel: consulta.visivel, opcoesEmpresas: consulta.opcoesEmpresas, gravar: gravacao.gravar, excluir: gravacao.excluir,
};
