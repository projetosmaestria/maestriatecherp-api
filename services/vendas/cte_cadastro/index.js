/*
 * Venda e Faturamento > Consulta CT-e > Novo / Alterar / Visualizar (SAX desktop: VENDAS/form_cadastro/u_cadastroCTE.pas,
 * TFRM_CadastroCTE), etapa 6.1: CT-e normal, serviço normal e rodoviário (docs/cte/01_levantamento_cadastro.md).
 *   tabelas.js    domínios gravados em cad_cte, permissões e limites
 *   regras.js     normalização e validação do corpo da tela (puras)
 *   impostos.js   escolha das regras de ICMS, PIS/COFINS e IBS/CBS do CT-e e as contas
 *   origem.js     leitura do XML da NF-e
 *   consulta.js   opções, empresa, CFOP, partes, nota do SAX, XML, parcelas e o CT-e para alterar
 *   gravacao.js   inclusão e alteração em transação (cad_cte, filhas, parcelas e títulos)
 *   auditoria.js  resumo do CT-e para o log de alteração
 * A lista, a transmissão, o cancelamento e a exclusão ficam na Consulta CT-e (consulta_cte e fiscal/sysnf).
 */
module.exports = {
	tabelas: require('./tabelas'), regras: require('./regras'), impostos: require('./impostos'), consulta: require('./consulta'), gravacao: require('./gravacao'), auditoria: require('./auditoria'),
};
