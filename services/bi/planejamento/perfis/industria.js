/*
 * Perfil Indústria: produz para estoque ou sob pedido. O resultado depende de vender com margem, produzir sem perda e
 * entregar no prazo. [nível, indicador, { indicador que ele influencia: peso de 0 a 100 }], na ordem do modelo aprovado.
 */
const { montar } = require('./comuns');

const D = 'DIRETORIA';
const G = 'GERENCIA';
const S = 'SUPERVISAO';
const O = 'OPERACAO';

module.exports = montar([
	[D, 'receita_liquida'],
	[D, 'margem_ebitda'],
	[D, 'geracao_caixa_operacional'],
	[D, 'entregas_prazo_completas', { receita_liquida: 20 }],
	[D, 'ciclo_financeiro', { geracao_caixa_operacional: 50 }],
	[G, 'entrada_pedidos', { receita_liquida: 70 }],
	[G, 'margem_contribuicao', { margem_ebitda: 60 }],
	[G, 'eficiencia_global_maquinas', { margem_ebitda: 30, entregas_prazo_completas: 40 }],
	[G, 'custo_producao_sobre_receita', { margem_ebitda: 50 }],
	[G, 'cobertura_estoque', { ciclo_financeiro: 50, geracao_caixa_operacional: 30 }],
	[G, 'inadimplencia_30_dias', { geracao_caixa_operacional: 40, ciclo_financeiro: 30 }],
	[G, 'prazo_pedido_entrega', { entregas_prazo_completas: 50 }],
	[S, 'aderencia_plano_producao', { eficiencia_global_maquinas: 30, prazo_pedido_entrega: 50 }],
	[S, 'refugo_retrabalho', { custo_producao_sobre_receita: 40, eficiencia_global_maquinas: 30 }],
	[S, 'disponibilidade_maquinas', { eficiencia_global_maquinas: 40 }],
	[S, 'acuracidade_estoque', { cobertura_estoque: 30, prazo_pedido_entrega: 20 }],
	[S, 'conversao_orcamentos', { entrada_pedidos: 60 }],
	[S, 'desconto_medio', { margem_contribuicao: 50 }],
	[S, 'pontualidade_fornecedores', { prazo_pedido_entrega: 30, cobertura_estoque: 30 }],
	[S, 'variacao_custo_compra', { custo_producao_sobre_receita: 40 }],
	[O, 'pecas_boas_por_hora', { aderencia_plano_producao: 50 }],
	[O, 'tempo_medio_setup', { disponibilidade_maquinas: 30, aderencia_plano_producao: 20 }],
	[O, 'horas_parada_nao_planejada', { disponibilidade_maquinas: 60 }],
	[O, 'pecas_perdidas', { refugo_retrabalho: 70 }],
	[O, 'orcamentos_por_vendedor', { entrada_pedidos: 30 }],
	[O, 'itens_diferenca_inventario', { acuracidade_estoque: 70 }],
	[O, 'cobrancas_no_prazo', { inadimplencia_30_dias: 50 }],
], { clientes: 'receita_liquida', gerencia: 'eficiencia_global_maquinas' });
