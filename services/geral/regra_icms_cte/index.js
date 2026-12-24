/*
 * Venda e Faturamento > Tributações > Regras de ICMS do CT-e (SAX desktop: VENDAS/forms_consulta/uFrmConsultaRegraICMSCTe e
 * _Shared/forms_cadastro/uFrmCadastroRegraICMSCTe, permissão 712). O CT-e do desktop escolhe a regra em
 * TRegraICMSCTe.Create(empresa, UF início, UF fim, contribuinte).
 *   tabelas.js   domínios (CST do CT-e, destinatário contribuinte, UFs)
 *   regras.js    conferência e normalização e o conflito entre regras (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  estrutura do banco, listagem, regra completa, uso nos conhecimentos e o código da regra nova
 *   gravacao.js  gravar (regra + UFs numa transação, com a conferência de conflito) e excluir
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo, listar: consulta.listar, ler: consulta.ler, bruta: consulta.bruta, visivel: consulta.visivel, opcoesEmpresas: consulta.opcoesEmpresas, indisponiveis: consulta.indisponiveis,
	gravar: gravacao.gravar, excluir: gravacao.excluir,
};
