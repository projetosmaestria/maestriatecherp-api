/*
 * Perfil Serviços por assinatura: receita recorrente por contrato. O que manda é crescer a receita mensal sem perder
 * clientes nem gastar demais para conquistá-los. [nível, indicador, { indicador que ele influencia: peso de 0 a 100 }],
 * na ordem do modelo aprovado.
 */
const { montar } = require('./comuns');

const D = 'DIRETORIA';
const G = 'GERENCIA';
const S = 'SUPERVISAO';
const O = 'OPERACAO';

module.exports = montar([
	[D, 'receita_recorrente_mensal'],
	[D, 'retencao_liquida_receita'],
	[D, 'margem_ebitda'],
	[D, 'regra_dos_40'],
	[D, 'ltv_sobre_cac'],
	[G, 'mrr_novo', { receita_recorrente_mensal: 50, regra_dos_40: 30 }],
	[G, 'mrr_expansao', { receita_recorrente_mensal: 30, retencao_liquida_receita: 50 }],
	[G, 'churn_receita', { receita_recorrente_mensal: 40, retencao_liquida_receita: 50, ltv_sobre_cac: 40 }],
	[G, 'custo_aquisicao_cliente', { ltv_sobre_cac: 50, margem_ebitda: 20 }],
	[G, 'retorno_cac', { margem_ebitda: 20 }],
	[G, 'receita_media_por_conta', { receita_recorrente_mensal: 30, ltv_sobre_cac: 30 }],
	[G, 'margem_bruta_servico', { margem_ebitda: 50 }],
	[G, 'inadimplencia_faturado', { margem_ebitda: 20, churn_receita: 20 }],
	[S, 'conversao_oportunidades', { mrr_novo: 50, custo_aquisicao_cliente: 30 }],
	[S, 'ciclo_venda', { custo_aquisicao_cliente: 30, mrr_novo: 20 }],
	[S, 'oportunidades_qualificadas', { mrr_novo: 40 }],
	[S, 'prazo_implantacao', { churn_receita: 30, retorno_cac: 40 }],
	[S, 'chamados_no_prazo', { churn_receita: 40 }],
	[S, 'contas_em_risco', { churn_receita: 50 }],
	[S, 'reajustes_contrato_aplicados', { mrr_expansao: 40, receita_media_por_conta: 40 }],
	[S, 'custo_atendimento_por_conta', { margem_bruta_servico: 50 }],
	[O, 'contatos_prospeccao_vendedor_dia', { oportunidades_qualificadas: 50 }],
	[O, 'propostas_enviadas', { mrr_novo: 20, conversao_oportunidades: 20 }],
	[O, 'tempo_primeira_resposta', { chamados_no_prazo: 50, contas_em_risco: 20 }],
	[O, 'chamados_reabertos', { chamados_no_prazo: 30, custo_atendimento_por_conta: 40 }],
	[O, 'horas_implantacao_por_cliente', { prazo_implantacao: 60 }],
	[O, 'faturas_emitidas_na_data', { inadimplencia_faturado: 40 }],
	[O, 'contas_risco_com_contato', { contas_em_risco: 60 }],
], { clientes: 'retencao_liquida_receita', gerencia: 'margem_bruta_servico' });
