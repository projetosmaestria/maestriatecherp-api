/*
 * Tabelas de domínio das Regras de ICMS do CT-e (SAX desktop: _Shared/forms_cadastro/uFrmCadastroRegraICMSCTe e
 * _Shared/enumerados/uEnumTipoCSTCTe). Os códigos são os gravados em principal.regra_icms_cte.
 */

// CST do ICMS do CT-e, na ordem do desktop (o ENUM da coluna)
const CSTS = [
	['SIMPLES NACIONAL', 'Simples Nacional'], ['00', 'Tributada integralmente'], ['10', 'Tributada e com cobrança do ICMS por ST'],
	['20', 'Com redução de base de cálculo'], ['30', 'Isenta ou não tributada e com ICMS por ST'], ['40', 'Isenta'], ['41', 'Não tributada'],
	['50', 'Suspensão'], ['51', 'Diferimento'], ['60', 'ICMS cobrado anteriormente por ST'], ['70', 'Com redução de base de cálculo e ICMS por ST'],
	['90', 'Outros'],
];
const NOME_CST = Object.fromEntries(CSTS);
const CONTRIBUINTE = { INDIFERENTE: '(Indiferente)', S: 'Sim', N: 'Não' };
// UFs do início e do fim da prestação, como as listas do desktop (inclui EX, exterior)
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'EX', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

/** Rótulo do CST como no desktop ("00 / Tributada integralmente"; "Simples Nacional"). */
const rotuloCst = (cst) => (cst === 'SIMPLES NACIONAL' ? NOME_CST[cst] : NOME_CST[cst] ? `${cst} / ${NOME_CST[cst]}` : String(cst || ''));

module.exports = { CSTS, NOME_CST, CONTRIBUINTE, UFS, rotuloCst };
