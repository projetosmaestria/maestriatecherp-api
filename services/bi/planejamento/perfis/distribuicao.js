/*
 * Perfil Distribuição e atacado: compra e revende em volume. Ganha quem gira o estoque, atende o pedido completo e
 * mantém a carteira comprando. [nível, indicador, { indicador que ele influencia: peso de 0 a 100 }], na ordem do
 * modelo aprovado.
 */
const { montar } = require('./comuns');

const D = 'DIRETORIA';
const G = 'GERENCIA';
const S = 'SUPERVISAO';
const O = 'OPERACAO';

module.exports = montar([
	[D, 'receita_liquida'],
	[D, 'margem_liquida'],
	[D, 'retorno_sobre_estoque'],
	[D, 'ciclo_financeiro'],
	[D, 'clientes_ativos', { receita_liquida: 40 }],
	[G, 'margem_bruta', { margem_liquida: 60, retorno_sobre_estoque: 40 }],
	[G, 'positivacao_carteira', { clientes_ativos: 60, receita_liquida: 40 }],
	[G, 'giro_estoque', { retorno_sobre_estoque: 50, ciclo_financeiro: 40 }],
	[G, 'pedidos_atendidos_completos', { receita_liquida: 30, clientes_ativos: 30 }],
	[G, 'inadimplencia_30_dias', { ciclo_financeiro: 30, margem_liquida: 20 }],
	[G, 'custo_logistico_sobre_receita', { margem_liquida: 40 }],
	[G, 'prazo_medio_pagamento', { ciclo_financeiro: 30 }],
	[S, 'valor_medio_pedido', { receita_liquida: 40 }],
	[S, 'itens_por_pedido', { receita_liquida: 20, margem_bruta: 20 }],
	[S, 'ruptura_pedidos', { pedidos_atendidos_completos: 60 }],
	[S, 'estoque_parado_90_dias', { giro_estoque: 50 }],
	[S, 'pedidos_separados_sem_erro', { pedidos_atendidos_completos: 30, custo_logistico_sobre_receita: 30 }],
	[S, 'entregas_no_prazo', { pedidos_atendidos_completos: 40 }],
	[S, 'desconto_medio', { margem_bruta: 50 }],
	[S, 'clientes_reativados', { positivacao_carteira: 40 }],
	[O, 'contatos_por_vendedor_dia', { positivacao_carteira: 40, clientes_reativados: 30 }],
	[O, 'linhas_separadas_por_hora', { custo_logistico_sobre_receita: 30, entregas_no_prazo: 20 }],
	[O, 'tempo_pedido_expedicao', { entregas_no_prazo: 60 }],
	[O, 'devolucoes_erro_separacao', { pedidos_separados_sem_erro: 70 }],
	[O, 'sugestoes_compra_no_prazo', { ruptura_pedidos: 50 }],
	[O, 'cobrancas_no_prazo', { inadimplencia_30_dias: 50 }],
], { clientes: 'clientes_ativos', gerencia: 'pedidos_atendidos_completos' });
