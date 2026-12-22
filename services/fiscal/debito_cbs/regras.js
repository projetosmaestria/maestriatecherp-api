/*
 * Débitos de CBS — regras puras. Decisões de 21/12/2026 em docs/fiscal/debitos_cbs.md.
 * API da Receita: docs.receitafederal.gov.br/apuracao-cbs/debito.html (v1.5 de 11/12/2026).
 */

// Diferença aceita entre a CBS do XML e o apurado pela Receita (arredondamento dos itens). A mesma dos créditos
const TOLERANCIA = 0.05;
// A API devolve só o que mudou desde a última busca concluída, no máximo os últimos 8 dias
const DIAS_JANELA_RECEITA = 8;
// Aviso no sino antes de perder a janela
const DIAS_AVISO_LACUNA = 6;
const BUSCAS_POR_DIA = 4;

const SITUACOES = {
	CONFERE: 'Confere',
	VALOR_DIFERENTE: 'Valor diferente',
	INCONSISTENCIA: 'Inconsistência na Receita',
	CANCELADA_COM_DEBITO: 'Cancelada no MaestriaTech com débito',
	FALTA_NA_RECEITA: 'Falta na Receita',
	NAO_EMITIDA_SAX: 'Não emitida pelo MaestriaTech',
	AJUSTE_RECEITA: 'Ajuste da Receita',
	NAO_CONSULTADO: 'Ainda não consultado',
	SEM_XML: 'Sem XML',
	SEM_CBS: 'Sem CBS',
	CANCELADA: 'Cancelada',
};
const DIVERGENTES = ['VALOR_DIFERENTE', 'INCONSISTENCIA', 'CANCELADA_COM_DEBITO', 'FALTA_NA_RECEITA', 'NAO_EMITIDA_SAX'];
// "Pendentes" (filtro inicial da tela): tudo menos o que confere, o que não tem CBS, o cancelado sem débito e os ajustes
const NAO_PENDENTES = ['CONFERE', 'SEM_CBS', 'CANCELADA', 'AJUSTE_RECEITA'];
// Os alertas do sino depois de cada busca
const ALERTA = ['CANCELADA_COM_DEBITO', 'NAO_EMITIDA_SAX'];

// Origens da seção 5.1 da documentação (o texto oficial só dá os nomes). O nome oficial vai junto na prévia
const ORIGENS = {
	0: ['NORMAL', 'Normal'],
	20: ['DEVOLUCAO_POR_PCONT', 'Devolução, débito pago pelo contribuinte'],
	21: ['DEVOLUCAO_POR_RAD', 'Devolução, débito recolhido pelo adquirente'],
	22: ['DEVOLUCAO_POR_CREDITO', 'Devolução, débito compensado com crédito'],
	23: ['DEVOLUCAO_POR_RECUSA_TOTAL_POR_PCONT', 'Recusa total, débito pago pelo contribuinte'],
	24: ['DEVOLUCAO_POR_RECUSA_TOTAL_POR_RAD', 'Recusa total, débito recolhido pelo adquirente'],
	25: ['DEVOLUCAO_POR_RECUSA_TOTAL_POR_CREDITO', 'Recusa total, débito compensado com crédito'],
	26: ['DEVOLUCAO_POR_APROPRIADO_NA_CRIACAO', 'Devolução, crédito apropriado na emissão'],
	27: ['DEVOLUCAO_POR_RECUSA_TOTAL_POR_APROPRIADO_NA_CRIACAO', 'Recusa total, crédito apropriado na emissão'],
	28: ['DEVOLUCAO_POR_CREDITO_PIS_COFINS', 'Devolução, compensado com crédito de PIS/COFINS'],
	29: ['DEVOLUCAO_POR_RECUSA_TOTAL_POR_CREDITO_PIS_COFINS', 'Recusa total, compensado com crédito de PIS/COFINS'],
	30: ['CANCELAMENTO_CREDITO', 'Cancelamento, compensado com crédito'],
	31: ['CANCELAMENTO_RAD', 'Cancelamento, recolhido pelo adquirente'],
	32: ['CANCELAMENTO_PCONT', 'Cancelamento, pago pelo contribuinte'],
	33: ['CANCELAMENTO_POR_APROPRIADO_NA_CRIACAO', 'Cancelamento, crédito apropriado na emissão'],
	34: ['CANCELAMENTO_POR_CREDITO_PIS_COFINS', 'Cancelamento, compensado com crédito de PIS/COFINS'],
	50: ['PERECIMENTO_TRANSPORTE_FOB', 'Perecimento no transporte (FOB)'],
	51: ['PERECIMENTO_TRANSPORTE_CIF', 'Perecimento no transporte (CIF)'],
	52: ['DEVOLUCAO_PERECIMENTO_TRANSPORTE_CIF_POR_PCONT', 'Perecimento no transporte (CIF), pago pelo contribuinte'],
	53: ['DEVOLUCAO_PERECIMENTO_TRANSPORTE_CIF_POR_RAD', 'Perecimento no transporte (CIF), recolhido pelo adquirente'],
	54: ['DEVOLUCAO_PERECIMENTO_TRANSPORTE_CIF_POR_CREDITO', 'Perecimento no transporte (CIF), compensado com crédito'],
	55: ['DEVOLUCAO_PERECIMENTO_TRANSPORTE_CIF_POR_APROPRIADO_NA_CRIACAO', 'Perecimento no transporte (CIF), crédito apropriado na emissão'],
	56: ['DEVOLUCAO_PERECIMENTO_TRANSPORTE_CIF_POR_CREDITO_PIS_COFINS', 'Perecimento no transporte (CIF), compensado com crédito de PIS/COFINS'],
};
const rotuloOrigem = (codigo) => {
	const o = ORIGENS[Number(codigo)];
	return o ? o[1] : `Origem ${codigo}`;
};

const MODELOS = {
	55: 'NF-e', 57: 'CT-e', 62: 'NFCom', 63: 'BP-e', 65: 'NFC-e', 66: 'NF3-e', 67: 'CT-e OS', 83: 'BP-e TA', 91: 'NFS-e', 92: 'NFS-e Via', 93: 'BP-e TM', 97: 'CT-e Simplificado',
	98: 'Pedido de utilização de crédito de PIS/COFINS',
};
const FINALIDADES = { 1: 'Normal', 2: 'Complementar', 3: 'Ajuste', 4: 'Devolução', 5: 'Nota de crédito', 6: 'Nota de débito' };

/**
 * Situação do documento (função pura, a mesma conta do SQL em catalogo.js — os testes conferem as duas).
 * d: { origemLinha, cancelado, origemXml, destacado, coberto, informado, temNormal, apurado, excedente, saldo }.
 */
function situacao(d) {
	if (d.origemLinha === 'RECEITA') return d.temNormal ? 'NAO_EMITIDA_SAX' : 'AJUSTE_RECEITA';
	if (d.cancelado) return d.saldo > TOLERANCIA ? 'CANCELADA_COM_DEBITO' : 'CANCELADA';
	if (d.origemXml === 'SEM_XML') return d.excedente > 0 ? 'INCONSISTENCIA' : 'SEM_XML';
	if (d.excedente > 0) return 'INCONSISTENCIA';
	if (!d.informado) {
		if (d.destacado <= 0) return 'SEM_CBS';
		return d.coberto ? 'FALTA_NA_RECEITA' : 'NAO_CONSULTADO';
	}
	return Math.abs(d.apurado - d.destacado) > TOLERANCIA ? 'VALOR_DIFERENTE' : 'CONFERE';
}

/** A justificativa vale enquanto a situação for a mesma que foi justificada. */
const justificado = (d) => d.justificado === true && d.justificadoSituacao === d.situacao;

module.exports = {
	TOLERANCIA, DIAS_JANELA_RECEITA, DIAS_AVISO_LACUNA, BUSCAS_POR_DIA, SITUACOES, DIVERGENTES, NAO_PENDENTES, ALERTA, ORIGENS, MODELOS, FINALIDADES,
	rotuloOrigem, situacao, justificado,
};
