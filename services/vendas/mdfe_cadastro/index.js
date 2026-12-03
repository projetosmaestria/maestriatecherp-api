/*
 * Venda e Faturamento > MDF-e > Novo / Alterar (SAX desktop: VENDAS/form_cadastro/u_cadastroMDFE.pas, TFRM_CadastroMDFE).
 *   tabelas.js    domínios gravados em cad_mdfe, permissão e limites
 *   regras.js     normalização e validação do corpo da tela (puras)
 *   consulta.js   opções da tela, dados da empresa, municípios, documento, veículo, condutor e o MDF-e para alterar
 *   gravacao.js   inclusão e alteração em transação (cad_mdfe e as filhas)
 *   auditoria.js  resumo do MDF-e para o log de alteração
 * A consulta, o detalhe, o XML e a exclusão ficam em services/vendas/mdfe.js. Transmitir, cancelar, encerrar e
 * imprimir o DAMDFE continuam no SAX desktop (certificado e ACBr).
 */
module.exports = {
	tabelas: require('./tabelas'),
	regras: require('./regras'),
	consulta: require('./consulta'),
	gravacao: require('./gravacao'),
	auditoria: require('./auditoria'),
};
