/*
 * Modelos prontos do gerador de relatórios: montagens que o usuário abre, ajusta e salva como dele. Ficam no código porque
 * são iguais para todas as empresas. Cada definição usa só chaves do catálogo da fonte e é conferida no teste
 * (test/relatorios/modelos.test.js); a permissão é a mesma de qualquer relatório: a da tela de origem e a de cada campo.
 */

const soma = (campo) => ({ campo, funcao: 'soma' });
const razao = (campo) => ({ campo, funcao: 'razao' });
const distintos = (campo) => ({ campo, funcao: 'distintos' });
const QUANTIDADE = { funcao: 'contagem' };
const periodo = (data, tipo) => ({ data, tipo, perguntar: 'S' });
const porMes = (campo) => ({ campo, intervalo: 'mes', ordem: 'nome', direcao: 'asc' });
const porDia = (campo) => ({ campo, intervalo: 'dia', ordem: 'nome', direcao: 'asc' });
/** Grupo do maior para o menor, pelo primeiro total. */
const ranking = (campo) => ({ campo, ordem: 'total', total: 0, direcao: 'desc' });
const grafico = (tipo, total) => ({ tipo, campo: total.campo || null, funcao: total.funcao });
const onde = (...itens) => ({ op: 'E', itens });

const MODELOS = [
	{
		chave: 'vendas_por_mes', nome: 'Vendas por mês', fonte: 'faturamento_itens',
		descricao: 'Faturamento líquido, notas e clientes de cada mês, nos últimos 12 meses.',
		definicao: {
			periodo: periodo('data_saida', 'ultimos_12_meses'), grupos: [porMes('data_saida')],
			totais: [soma('liquido'), distintos('numero_nf'), distintos('cliente')], grafico: grafico('linha', soma('liquido')),
		},
	},
	{
		chave: 'melhores_clientes', nome: 'Clientes que mais compram', fonte: 'faturamento_itens',
		descricao: 'Clientes do maior para o menor faturamento no ano.',
		definicao: {
			periodo: periodo('data_saida', 'ano_atual'), grupos: [ranking('cliente')],
			totais: [soma('liquido'), distintos('numero_nf')], grafico: grafico('barras', soma('liquido')),
		},
	},
	{
		chave: 'produtos_mais_vendidos', nome: 'Produtos mais vendidos', fonte: 'faturamento_itens',
		descricao: 'Produtos do maior para o menor faturamento, com a quantidade e o preço médio.',
		definicao: {
			periodo: periodo('data_saida', 'mes_atual'), grupos: [ranking('produto')],
			totais: [soma('liquido'), soma('quantidade'), razao('preco_medio')], grafico: grafico('barras', soma('liquido')),
		},
	},
	{
		chave: 'lucro_por_vendedor', nome: 'Lucro por vendedor', fonte: 'faturamento_itens',
		descricao: 'Faturamento, lucro bruto e % de lucro de cada vendedor.',
		definicao: {
			periodo: periodo('data_saida', 'mes_atual'), grupos: [ranking('vendedor')],
			totais: [soma('lucro'), soma('liquido'), razao('margem')], grafico: grafico('barras', soma('lucro')),
		},
	},
	{
		chave: 'orcamentos_por_vendedor', nome: 'Orçamentos em aberto por vendedor', fonte: 'orcamentos',
		descricao: 'Quanto cada vendedor tem em negociação e há quantos dias, em média.',
		definicao: {
			periodo: periodo('data_cadastro', 'ultimos_12_meses'), filtro: onde({ campo: 'situacao', operador: 'em', valor: ['EA'] }), grupos: [ranking('vendedor')],
			totais: [soma('total_geral'), QUANTIDADE, { campo: 'dias_em_aberto', funcao: 'media' }], grafico: grafico('barras', soma('total_geral')),
		},
	},
	{
		chave: 'orcamentos_parados', nome: 'Orçamentos parados', fonte: 'orcamentos',
		descricao: 'Orçamentos em aberto, do mais antigo para o mais novo.',
		definicao: {
			periodo: periodo('data_cadastro', 'ultimos_12_meses'), filtro: onde({ campo: 'situacao', operador: 'em', valor: ['EA'] }),
			colunas: ['orcamento', 'data_cadastro', 'dias_em_aberto', 'cliente', 'vendedor', 'total_geral'], totais: [soma('total_geral'), QUANTIDADE],
			ordem: [{ campo: 'dias_em_aberto', direcao: 'desc' }],
		},
	},
	{
		chave: 'produtos_mais_orcados', nome: 'Produtos mais orçados', fonte: 'orcamentos_itens',
		descricao: 'O que os clientes mais pediram para orçar e não virou pedido.',
		definicao: {
			periodo: periodo('data_cadastro', 'ultimos_90'), grupos: [ranking('produto')],
			totais: [soma('total'), soma('quantidade'), distintos('orcamento')], grafico: grafico('barras', soma('total')),
		},
	},
	{
		chave: 'conversao_por_vendedor', nome: 'Conversão por vendedor', fonte: 'orcamentos_conversao',
		descricao: 'Quantos orçamentos de cada vendedor viraram pedido, em quantidade e em valor, sem as vendas diretas.',
		definicao: {
			periodo: periodo('data_cadastro', 'ultimos_12_meses'), grupos: [ranking('vendedor')],
			totais: [razao('taxa_quantidade'), razao('taxa_valor'), QUANTIDADE, soma('convertidos'), soma('valor_convertido'), { campo: 'dias_ate_pedido', funcao: 'media' }],
			grafico: grafico('barras', razao('taxa_quantidade')),
		},
	},
	{
		chave: 'pedidos_por_situacao', nome: 'Pedidos por situação', fonte: 'pedidos',
		descricao: 'Quantos pedidos e que valor há em cada situação.',
		definicao: {
			periodo: periodo('data_pedido', 'mes_atual'), grupos: [ranking('situacao')],
			totais: [soma('total_geral'), QUANTIDADE], grafico: grafico('pizza', soma('total_geral')),
		},
	},
	{
		chave: 'produtos_a_entregar', nome: 'Produtos a entregar', fonte: 'pedidos_itens',
		descricao: 'Itens de pedidos com saldo a atender, agrupados por produto.',
		definicao: {
			periodo: periodo('data_pedido', 'ultimos_90'), filtro: onde({ campo: 'saldo', operador: 'maior', valor: 0 }),
			grupos: [{ campo: 'produto', ordem: 'nome', direcao: 'asc' }], detalhe: 'S', colunas: ['pedido', 'data_pedido', 'previsao_entrega', 'cliente', 'quantidade', 'saldo'],
			totais: [soma('saldo')],
		},
	},
	{
		chave: 'clientes_em_atraso', nome: 'Clientes em atraso', fonte: 'contas_receber',
		descricao: 'Quem tem títulos vencidos, do maior para o menor valor.',
		definicao: {
			periodo: periodo('vencimento', 'ultimos_12_meses'), filtro: onde({ campo: 'situacao', operador: 'em', valor: ['vencido'] }),
			grupos: [ranking('cliente')], totais: [soma('valor_aberto'), QUANTIDADE, { campo: 'dias_atraso', funcao: 'maximo' }], grafico: grafico('barras', soma('valor_aberto')),
		},
	},
	{
		chave: 'a_receber_por_dia', nome: 'A receber nos próximos 30 dias', fonte: 'contas_receber',
		descricao: 'Valor em aberto que vence em cada dia.',
		definicao: {
			periodo: periodo('vencimento', 'proximos_30'), grupos: [porDia('vencimento')],
			totais: [soma('valor_aberto'), QUANTIDADE], grafico: grafico('colunas', soma('valor_aberto')),
		},
	},
	{
		chave: 'recebido_por_tipo', nome: 'Recebido por tipo de recebimento', fonte: 'contas_receber',
		descricao: 'Como os clientes pagaram no mês: Pix, boleto, cartão e outros.',
		definicao: {
			periodo: periodo('data_pagamento', 'mes_atual'), grupos: [ranking('tipo_recebimento')],
			totais: [soma('valor_pago'), QUANTIDADE], grafico: grafico('pizza', soma('valor_pago')),
		},
	},
	{
		chave: 'a_pagar_por_dia', nome: 'A pagar nos próximos 30 dias', fonte: 'contas_pagar',
		descricao: 'Valor em aberto que vence em cada dia.',
		definicao: {
			periodo: periodo('vencimento', 'proximos_30'), grupos: [porDia('vencimento')],
			totais: [soma('valor_aberto'), QUANTIDADE], grafico: grafico('colunas', soma('valor_aberto')),
		},
	},
	{
		chave: 'contas_por_plano', nome: 'Contas a pagar por plano financeiro', fonte: 'contas_pagar',
		descricao: 'Para onde vai o dinheiro: títulos do mês por classificação, pagos e em aberto.',
		definicao: {
			periodo: periodo('vencimento', 'mes_atual'), grupos: [ranking('plano_financeiro')],
			totais: [soma('valor'), soma('valor_pago'), soma('valor_aberto')], grafico: grafico('barras', soma('valor')),
		},
	},
	{
		chave: 'compras_por_fornecedor', nome: 'Compras por fornecedor', fonte: 'pedidos_compra',
		descricao: 'Fornecedores do maior para o menor valor comprado no ano.',
		definicao: {
			periodo: periodo('data_pedido', 'ano_atual'), grupos: [ranking('fornecedor')],
			totais: [soma('total_geral'), QUANTIDADE], grafico: grafico('barras', soma('total_geral')),
		},
	},
	{
		chave: 'compras_por_mes', nome: 'Compras por mês', fonte: 'pedidos_compra',
		descricao: 'Valor comprado, pedidos e fornecedores de cada mês, nos últimos 12 meses.',
		definicao: {
			periodo: periodo('data_pedido', 'ultimos_12_meses'), grupos: [porMes('data_pedido')],
			totais: [soma('total_geral'), QUANTIDADE, distintos('fornecedor')], grafico: grafico('linha', soma('total_geral')),
		},
	},
	{
		chave: 'produtos_a_receber', nome: 'Produtos a receber', fonte: 'pedidos_compra_itens',
		descricao: 'O que foi comprado e ainda não chegou, agrupado por produto.',
		definicao: {
			periodo: periodo('data_pedido', 'ultimos_12_meses'), filtro: onde({ campo: 'saldo', operador: 'maior', valor: 0 }),
			grupos: [{ campo: 'produto', ordem: 'nome', direcao: 'asc' }], detalhe: 'S', colunas: ['pedido', 'previsao_entrega', 'fornecedor', 'quantidade', 'saldo', 'saldo_valor'],
			totais: [soma('saldo'), soma('saldo_valor')],
		},
	},
	{
		chave: 'entregas_atrasadas', nome: 'Entregas atrasadas dos fornecedores', fonte: 'pedidos_compra',
		descricao: 'Pedidos com a previsão de entrega vencida e ainda não recebidos por inteiro.',
		definicao: {
			periodo: periodo('previsao_entrega', 'ultimos_12_meses'), filtro: onde({ campo: 'data_recebimento', operador: 'atrasada' }),
			grupos: [{ campo: 'fornecedor', ordem: 'nome', direcao: 'asc' }], detalhe: 'S', colunas: ['pedido', 'data_pedido', 'previsao_entrega', 'dias_atraso', 'comprador', 'total_geral'],
			totais: [soma('total_geral'), QUANTIDADE, { campo: 'dias_atraso', funcao: 'maximo' }], ordem: [{ campo: 'dias_atraso', direcao: 'desc' }],
		},
	},
	{
		chave: 'valor_estoque_por_grupo', nome: 'Valor do estoque por grupo', fonte: 'estoque',
		descricao: 'Quanto há parado em cada grupo de produtos, pelo custo médio.',
		definicao: { grupos: [ranking('grupo')], totais: [soma('valor_estoque'), distintos('produto')], grafico: grafico('barras', soma('valor_estoque')) },
	},
	{
		chave: 'abaixo_do_minimo', nome: 'Produtos abaixo do estoque mínimo', fonte: 'estoque',
		descricao: 'O que precisa ser reposto em cada setor, inclusive o que já zerou.',
		definicao: {
			filtro: onde({ campo: 'abaixo_minimo', operador: 'sim' }), grupos: [{ campo: 'setor', ordem: 'nome', direcao: 'asc' }], detalhe: 'S',
			colunas: ['produto_codigo', 'produto', 'estoque', 'estoque_minimo', 'ult_fornecedor'], totais: [distintos('produto')],
			ordem: [{ campo: 'produto', direcao: 'asc' }], opcoes: { incluir_zerados: 'S' },
		},
	},
	{
		chave: 'entradas_saidas_por_mes', nome: 'Entradas e saídas do estoque por mês', fonte: 'estoque_movimentos',
		descricao: 'O que entrou e o que saiu do estoque em cada mês, sem as transferências entre setores.',
		definicao: {
			periodo: periodo('data', 'ultimos_12_meses'), filtro: onde({ campo: 'tipo_mvto', operador: 'nao_em', valor: ['T'] }),
			grupos: [porMes('data')], totais: [soma('entradas'), soma('saidas'), soma('diferenca')], grafico: grafico('colunas', soma('saidas')),
		},
	},
	{
		chave: 'produtos_com_mais_saida', nome: 'Produtos com mais saída', fonte: 'estoque_movimentos',
		descricao: 'Produtos que mais saíram por nota, requisição, expedição e produção, na unidade base de cada um.',
		definicao: {
			periodo: periodo('data', 'ultimos_90'), filtro: onde({ campo: 'tipo_mvto', operador: 'em', valor: ['F', 'Q', 'R', 'E', 'PU'] }, { campo: 'ent_sai', operador: 'em', valor: ['S'] }),
			grupos: [ranking('produto')], totais: [soma('saidas'), distintos('documento')], grafico: grafico('barras', soma('saidas')),
		},
	},
	{
		chave: 'consumo_por_setor', nome: 'Consumo por setor requisitante', fonte: 'estoque_movimentos',
		descricao: 'Valor das requisições de material de cada setor, pelo custo médio, e o que voltou ao estoque por estorno.',
		definicao: {
			periodo: periodo('data', 'mes_atual'), filtro: onde({ campo: 'tipo_mvto', operador: 'em', valor: ['Q'] }),
			grupos: [ranking('setor_destino')], totais: [soma('valor_saidas'), soma('valor_entradas'), distintos('produto')], grafico: grafico('barras', soma('valor_saidas')),
		},
	},
	{
		chave: 'acertos_por_colaborador', nome: 'Acertos de estoque por colaborador', fonte: 'estoque_movimentos',
		descricao: 'Os acertos de cada colaborador, com o produto, a quantidade e o histórico.',
		definicao: {
			periodo: periodo('data', 'mes_atual'), filtro: onde({ campo: 'tipo_mvto', operador: 'em', valor: ['A'] }),
			grupos: [{ campo: 'colaborador_acerto', ordem: 'nome', direcao: 'asc' }], detalhe: 'S', colunas: ['data', 'documento', 'produto', 'setor', 'entradas', 'saidas', 'historico_acerto'],
			totais: [QUANTIDADE, soma('entradas'), soma('saidas')],
		},
	},
];

const MODELOS_PPCP = [
	{
		chave: 'ordens_atrasadas', nome: 'Ordens de produção atrasadas', fonte: 'ordens_producao',
		descricao: 'Ordens abertas com a previsão vencida, da mais atrasada para a menos atrasada.',
		definicao: {
			periodo: periodo('previsao', 'ultimos_12_meses'), filtro: onde({ campo: 'atrasada', operador: 'sim' }),
			colunas: ['ordem', 'produto', 'clientes', 'previsao', 'dias_atraso', 'etapa_atual', 'quantidade', 'concluida'], totais: [QUANTIDADE],
			ordem: [{ campo: 'dias_atraso', direcao: 'desc' }],
		},
	},
	{
		chave: 'ordens_encerradas_por_mes', nome: 'Ordens encerradas por mês', fonte: 'ordens_producao',
		descricao: 'Ordens, produtos e quantidade concluída de cada mês, nos últimos 12 meses.',
		definicao: {
			periodo: periodo('termino', 'ultimos_12_meses'), filtro: onde({ campo: 'situacao', operador: 'em', valor: ['E'] }), grupos: [porMes('termino')],
			totais: [QUANTIDADE, distintos('produto'), soma('concluida'), { campo: 'dias_producao', funcao: 'media' }], grafico: grafico('colunas', QUANTIDADE),
		},
	},
	{
		chave: 'producao_por_produto', nome: 'Produção por produto', fonte: 'ordens_producao',
		descricao: 'Produtos das ordens encerradas, da maior para a menor quantidade concluída, na unidade base de cada um.',
		definicao: {
			periodo: periodo('termino', 'ultimos_90'), filtro: onde({ campo: 'situacao', operador: 'em', valor: ['E'] }), grupos: [ranking('produto')],
			totais: [soma('concluida'), QUANTIDADE], grafico: grafico('barras', soma('concluida')),
		},
	},
	{
		chave: 'tempo_por_celula', nome: 'Tempo previsto e realizado por célula', fonte: 'producao_etapas',
		descricao: 'Horas previstas e realizadas em cada célula, só das etapas com os dois tempos.',
		definicao: {
			periodo: periodo('termino_real', 'ultimos_90'), filtro: onde({ campo: 'com_os_dois_tempos', operador: 'sim' }), grupos: [ranking('celula')],
			totais: [soma('realizado'), soma('previsto'), soma('diferenca'), razao('percentual_tempo'), QUANTIDADE], grafico: grafico('barras', soma('realizado')),
		},
	},
	{
		chave: 'perdas_por_produto', nome: 'Perdas por produto', fonte: 'producao_apontamentos',
		descricao: 'Quanto se perdeu de cada produto, em todas as etapas, e em quantas ordens.',
		definicao: {
			periodo: periodo('data', 'ultimos_90'), filtro: onde({ campo: 'perdido', operador: 'maior', valor: 0 }), grupos: [ranking('produto')],
			totais: [soma('perdido'), distintos('ordem')], grafico: grafico('barras', soma('perdido')),
		},
	},
	{
		chave: 'producao_por_dia', nome: 'Produção por dia', fonte: 'producao_apontamentos',
		descricao: 'O que ficou pronto em cada dia: os apontamentos da última etapa das ordens.',
		definicao: {
			periodo: periodo('data', 'mes_atual'), filtro: onde({ campo: 'ultima_etapa', operador: 'sim' }), grupos: [porDia('data')],
			totais: [soma('produzido'), soma('perdido'), distintos('ordem')], grafico: grafico('colunas', soma('produzido')),
		},
	},
];

const completo = (m) => ({
	...m, definicao: { fonte: m.fonte, periodo: null, filtro: null, colunas: [], grupos: [], totais: [], ordem: [], detalhe: 'N', opcoes: {}, grafico: null, ...m.definicao },
});

module.exports = { todos: () => [...MODELOS, ...MODELOS_PPCP].map(completo) };
