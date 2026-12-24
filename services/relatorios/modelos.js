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
