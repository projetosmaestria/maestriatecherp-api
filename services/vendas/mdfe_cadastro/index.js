/*
 * Venda e Faturamento > MDF-e > Novo / Alterar (SAX desktop: VENDAS/form_cadastro/u_cadastroMDFE.pas, TFRM_CadastroMDFE).
 *   tabelas.js    domínios gravados em cad_mdfe, permissão e limites
 *   regras.js     normalização e validação do corpo da tela (puras)
 *   exigencias.js CIOT, NCM e pagamento do frete que a SEFAZ exige (puras, também usadas na transmissão)
 *   pagamento.js  parcelas e conta bancária dos CT-e do MDF-e
 *   pagamento_frete.js pagamento do frete informado no próprio MDF-e: regras, leitura e gravação
 *   consulta.js   opções da tela, dados da empresa, municípios, documento, veículo, condutor e o MDF-e para alterar
 *   gravacao.js   inclusão e alteração em transação (cad_mdfe e as filhas)
 *   auditoria.js  resumo do MDF-e para o log de alteração
 * A consulta, o detalhe, o XML e a exclusão ficam em services/vendas/mdfe.js; transmitir, consultar na
 * SEFAZ e o DAMDFE, em services/fiscal/sysnf/mdfe.js; encerrar e cancelar, em mdfe_eventos.js.
 */
module.exports = {
	tabelas: require('./tabelas'),
	regras: require('./regras'),
	consulta: require('./consulta'),
	gravacao: require('./gravacao'),
	auditoria: require('./auditoria'),
};
