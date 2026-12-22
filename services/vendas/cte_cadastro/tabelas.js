/*
 * Domínios do cadastro de CT-e (SAX desktop: VENDAS/form_cadastro/u_cadastroCTE.pas, TFRM_CadastroCTE), com os códigos que
 * o desktop grava em cad_cte e que a emissão (services/fiscal/sysnf/cte_payload.js) lê. Só o modal rodoviário
 * (docs/cte/01_levantamento_cadastro.md).
 */

const { COM_ANTERIOR } = require('../../fiscal/sysnf/cte_payload');

// Permissões: visualizar é a 033.01 da Consulta CT-e; incluir e alterar são próprias do SAX Web (o desktop não confere nada)
const PERMISSOES = {
	consultar: { codigo: '033.01', funcao: 'Consultar (033.01)', grupo: '033 - Gerenciador de faturamentos' },
	incluir: { codigo: '1065.01', funcao: 'Incluir (1065.01)', grupo: '1065 - Cadastro de CT-e' },
	alterar: { codigo: '1065.02', funcao: 'Alterar (1065.02)', grupo: '1065 - Cadastro de CT-e' },
};

/** TIPO_CTE. O 2 (anulação) não existe no leiaute 4.00. */
const TIPOS_CTE = { 0: 'Normal', 1: 'Complemento de valores', 3: 'Substituição' };
/** TIPO_SERV. O 4 (vinculado a multimodal) não é emitido pelo SAX Web. */
const TIPOS_SERVICO = { 0: 'Normal', 1: 'Subcontratação', 2: 'Redespacho', 3: 'Redespacho intermediário' };
/** TOMADOR_RESPONSAVEL → a parte do CT-e que paga o frete. */
const TOMADORES = { 0: 'Remetente', 1: 'Expedidor', 2: 'Recebedor', 3: 'Destinatário', 4: 'Outros' };
const PARTE_DO_TOMADOR = { 0: 'remetente', 1: 'expedidor', 2: 'recebedor', 3: 'destinatario' };
/** IND_IE_TOMADOR. */
const CONTRIBUINTES = { 1: 'Contribuinte do ICMS', 2: 'Contribuinte isento de inscrição', 9: 'Não contribuinte' };
/** MODALIDADE_FRETE (combo do desktop). */
const FRETES = {
	C: 'Por conta do remetente (CIF)', F: 'Por conta do destinatário (FOB)', T: 'Por conta de terceiros', R: 'Transporte próprio do remetente',
	D: 'Transporte próprio do destinatário', S: 'Sem frete',
};
/** COD_CST aceitos no CT-e (99 é o Simples Nacional no SAX). */
const CSTS = {
	0: '00 - Tributação normal', 20: '20 - Tributação com redução da base', 40: '40 - Isenção', 41: '41 - Não tributada', 51: '51 - Diferimento',
	90: '90 - Outros', 99: 'Simples Nacional',
};
const CST_COM_VALOR = [0, 20, 90];
const CST_DA_REGRA = { 'SIMPLES NACIONAL': 99, '00': 0, 20: 20, 40: 40, 41: 41, 51: 51, 90: 90 };
/** Unidades do leiaute do CT-e (cUnid) e as medidas oferecidas na carga. */
const UNIDADES = { KG: 'Quilograma (KG)', TON: 'Tonelada (TON)', UNIDADE: 'Unidade', M3: 'Metro cúbico (M3)', LITROS: 'Litros', MMBTU: 'MMBTU' };
const TIPOS_MEDIDA = ['PESO BRUTO', 'PESO LIQUIDO', 'PESO DECLARADO', 'PESO CUBADO', 'VOLUMES', 'QUANTIDADE', 'CAIXA', 'PALLET'];
/** TIPO_DOC de cte_documentos_anexos. SUB (CT-e substituído) e ANU (anulação, do desktop) não são documentos transportados. */
const DOCUMENTOS = { NFE: 'NF-e', CTE: 'CT-e anterior', OUT: 'Outro documento' };

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'EX', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
/** series.NUM_AUTO: 3 informado, 2 sugerido (o usuário pode mudar), demais automático. */
const NUMERACAO = { SUGERIDA: '2', MANUAL: '3' };
const EDITAVEIS = ['N', 'R'];
const LIMITES = { servicos: 20, documentos: 500, carga: 50, parcelas: 60, observacoes: 300, produto: 60, outras: 20, observacao_substituicao: 500, dias_substituicao: 60, meses_complemento: 12 };

const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

module.exports = {
	PERMISSOES, TIPOS_CTE, TIPOS_SERVICO, COM_ANTERIOR, TOMADORES, PARTE_DO_TOMADOR, CONTRIBUINTES, FRETES, CSTS, CST_COM_VALOR, CST_DA_REGRA, UNIDADES, TIPOS_MEDIDA, DOCUMENTOS, UFS, NUMERACAO,
	EDITAVEIS, LIMITES, opcoes,
};
