/*
 * Arquivo ADRC-ST do Paraná: leiaute 110 (manual 1.6, seções 3 e 4), só os registros da venda para outros estados.
 * Campo = [nome, tipo, obrigatório]. Tipos do manual: N4* = 4 algarismos exatos; N9 = até 9; N9v2 = até 9 inteiros e 2
 * decimais (vírgula); C100 = até 100 caracteres; D = data DDMMAAAA; M = mês MMAAAA. O registro 1115 (guia) vai logo depois
 * do 1110 a que pertence.
 */

const VERSAO = '110';
const O = true; // obrigatório
const DOCUMENTO = (destinatario) => [['DT_DOC', 'D', O], ['CST_CSOSN', 'N3', O], ['CHAVE', 'N44*', O], ['N_NF', 'N9', O], ['CNPJ_EMIT', 'N14*', O], ['UF_EMIT', 'C2*', O], [destinatario, destinatario === 'CNPJ_DEST' ? 'N14*' : 'N14', O], ['UF_DEST', 'C2*', O],
	['CFOP', 'N4*', O], ['N_ITEM', 'N3', O], ['UNID_ITEM', 'C10', O]];
const REFERENCIA = [['CHAVE_REF', 'N44*', O], ['N_ITEM_REF', 'N3', O]];
const [DT_DOC, ...RESTO_COMPRA] = DOCUMENTO('CNPJ_DEST');

const LEIAUTE = {
	'0000': [['COD_VERSAO', 'N3*', O], ['MES_ANO', 'M', O], ['CNPJ', 'N14*', O], ['IE', 'N10*', O], ['NOME', 'C100', O], ['CD_FIN', 'N1*', O], ['N_REG_ESPECIAL', 'C10'], ['CNPJ_CD', 'N14*'], ['IE_CD', 'N10*'],
		['OPCAO_R1200', 'N1*'], ['OPCAO_R1300', 'N1*'], ['OPCAO_R1400', 'N1*'], ['OPCAO_R1500', 'N1*']],
	1000: [['IND_FECOP', 'N1*', O], ['COD_ITEM', 'C60', O], ['COD_BARRAS', 'N14'], ['COD_ANP', 'N9*'], ['NCM', 'N8*', O], ['CEST', 'N7*', O], ['DESCR_ITEM', 'C150', O], ['UNID_ITEM', 'C10', O], ['ALIQ_ICMS_ITEM', 'N2v2', O],
		['ALIQ_FECOP', 'N1v2'], ['QTD_TOT_ENTRADA', 'N9v3', O], ['QTD_TOT_SAIDA', 'N9v3', O]],
	1100: [['QTD_TOT_ENTRADA', 'N9v3', O], ['MENOR_VL_UNIT_ITEM', 'N9v2', O], ['VL_BC_ICMSST_UNIT_MED', 'N9v2', O], ['VL_TOT_ICMS_SUPORT_ENTR', 'N9v2', O], ['VL_UNIT_MED_ICMS_SUPORT_ENTR', 'N9v2', O]],
	1110: [DT_DOC, ['COD_RESP_RET', 'N1*', O], ...RESTO_COMPRA, ['QTD_ENTRADA', 'N9v3', O], ['VL_UNIT_ITEM', 'N9v2', O], ['VL_BC_ICMS_ST', 'N9v2', O], ['VL_ICMS_SUPORT_ENTR', 'N9v2', O]],
	1115: [['TP_GUIA', 'N1*', O], ['NUM_IDENT', 'N16*', O], ['DT_DOC', 'D', O], ['DT_PAG', 'D', O], ['COD_ARRECAD', 'N6*', O], ['VL_RECOL', 'N9v2', O]],
	1120: [...DOCUMENTO('CNPJ_DEST'), ['QTD_DEVOLVIDA', 'N9v3', O], ['VL_UNIT_ITEM', 'N9v2', O], ['VL_BC_ICMS_ST', 'N9v2', O], ['VL_ICMS_SUPORT_ENTR', 'N9v2', O], ...REFERENCIA],
	1300: [['QTD_TOT_SAIDA', 'N9v3', O], ['VL_TOT_ICMS_EFETIVO', 'N9v2', O], ['VL_CONFRONTO_ICMS_ENTRADA', 'N9v2', O], ['RESULT_RECUPERAR_RESSARCIR', 'N9v2', O], ['APUR_ICMSST_RECUPERAR_RESSARCIR', 'N9v2', O], ['APUR_FECOP_RESSARCIR', 'N9v2', O]],
	1310: [...DOCUMENTO('CNPJ_CPF_DEST'), ['QTD_SAIDA', 'N9v3', O], ['VL_UNIT_ITEM', 'N9v2', O], ['VL_ICMS_EFET', 'N9v2', O]],
	1320: [...DOCUMENTO('CNPJ_CPF_DEST'), ['QTD_DEVOLVIDA', 'N9v3', O], ['VL_UNIT_ITEM', 'N9v2', O], ['VL_ICMS_EFET', 'N9v2', O], ...REFERENCIA],
	1999: [['QTD_LIN', 'N9', O]],
	9000: [['REG1200_ICMSST_RECUPERAR_RESSARCIR', 'N9v2', O], ['REG1200_ICMSST_COMPLEMENTAR', 'N9v2', O], ['REG1300_ICMSST_RECUPERAR_RESSARCIR', 'N9v2', O], ['REG1400_ICMSST_RECUPERAR_RESSARCIR', 'N9v2', O],
		['REG1500_ICMSST_RECUPERAR_RESSARCIR', 'N9v2', O], ['REG9000_FECOP_RESSARCIR', 'N9v2', O], ['REG9000_FECOP_COMPLEMENTAR', 'N9v2', O]],
	9999: [['QTD_LIN', 'N9', O]],
};

/** Registro que pode vir antes de cada um (ordem do manual, com o 1115 logo depois do 1110 dele). */
const ANTES = {
	'0000': [null], 1000: ['0000', '1310', '1320'], 1100: ['1000'], 1110: ['1100', '1110', '1115'], 1115: ['1110'], 1120: ['1110', '1115', '1120'], 1300: ['1110', '1115', '1120'], 1310: ['1300', '1310'],
	1320: ['1310', '1320'], 1999: ['1310', '1320'], 9000: ['1999'], 9999: ['9000'],
};

const partesDoTipo = (tipo) => { const [, letra, tamanho, casas, exato] = /^([NCDM])(\d*)(?:v(\d))?(\*?)$/.exec(tipo); return { letra, tamanho: Number(tamanho), casas: Number(casas) || 0, exato: !!exato }; };

/** Anexo II do manual: caracteres aceitos. Aspas, barra invertida, º, ² e ü, por exemplo, não estão na lista. */
const ACEITOS = new Set(" !#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{}~´ÀÁÂÃÇÈÉÊÌÍÎÒÓÔÕÙÚÛÜàáâãçèéêìíîòóôõùúû");

module.exports = { VERSAO, LEIAUTE, ANTES, ACEITOS, partesDoTipo };
