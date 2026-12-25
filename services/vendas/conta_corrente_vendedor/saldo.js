const b = require('../../financeiro/baixa/banco');
const calculo = require('./faturamento_calculo');
const { opcional, empresaDaNota, usaContaCorrente, tabelasDaEmpresa, sim } = require('./empresa');
const { APROVADOS_PRODUTO } = require('../faturar_pedido/regras');

/*
 * Quanto o pedido vai mexer na conta corrente do vendedor: a mesma conta do lançamento ao faturar (faturamento.js), usada
 * pela janela da aprovação (aprovacao.js) e pelas travas do orçamento (controllers/vendas/pedido_venda_travas.js).
 *
 *   contexto({ filial, vendedor, forma, transacao }, t)   parâmetros da empresa, vendedor e transação
 *   movimento(ctx, { itens, frete, produtos })            { venda, frete, pedido, desconto_forma } com sinal (sem banco)
 *   lerItens(codigo, t)                                   itens gravados do pedido
 *   exigeFob(ctx, { modalidade, total, frete })           a venda só pode sair com frete FOB (sem banco)
 *   alemDoLimite(ctx, saldo)                              saldo negativo maior que o limite do vendedor
 */

const num = (v) => Number(v) || 0;
const { r2 } = calculo;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).replace(/\0/g, '').trim();
// A empresa não paga o frete: por conta do destinatário (F), sem frete (S) e transporte próprio (R e D)
const SEM_FRETE_DA_EMPRESA = ['F', 'S', 'R', 'D'];

const lerItens = (codigo, t) => b.consultar(`SELECT i.CODIGO id, i.SEQUENCIA sequencia, i.PRODUTO produto, TRIM(p.DESCRICAO) descricao, TRIM(p.NUM_ORIGINAL) identificacao,
		TRIM(i.UNIDADE) unidade, i.ITEM_UNID item_unid, i.QUANTIDADE quantidade, i.UNITARIO unitario, i.DESCONTO desconto, i.PRECO_TABELA preco_tabela, i.TABELA tabela_preco,
		TRIM(tp.DESCRICAO) tabela_nome, i.FATOR_VAL fator_val, i.FATOR_QTDE fator_qtde, i.QTDE_FATURADA faturada, i.APROVADO aprovado
	FROM ${b.PRI()}.pro_orca i
	LEFT JOIN ${b.PUB()}.cad_prod p ON p.CODIGO = i.PRODUTO
	LEFT JOIN ${b.PUB()}.tab_precos tp ON tp.CODIGO = i.TABELA
	WHERE i.ORCAMENTO = :codigo ORDER BY i.SEQUENCIA, i.CODIGO`, { codigo }, t);

/** O item será faturado (reprovado e em troca ficam de fora, como no faturamento). Item novo ainda não tem a situação. */
const entra = (i) => num(i.produto) > 0 && (i.aprovado === undefined || APROVADOS_PRODUTO.includes(texto(i.aprovado).toUpperCase()));

async function contexto({ filial, vendedor, forma, transacao }, t) {
	const e = await empresaDaNota(num(filial), t);
	const [v] = num(vendedor) && usaContaCorrente(e) ? await b.consultar(`SELECT v.*, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) nome_vendedor FROM ${b.PUB()}.cad_vend v WHERE v.CODIGO = :vendedor`, { vendedor: num(vendedor) }, t) : [];
	const vend = v || {};
	const ctx = {
		empresa: e, usa: usaContaCorrente(e), ativa: sim(vend.CALCULO_CONTA_CORRENTE_ATIVA), tabelas: null, lanca: true, brinde: false, financeiro: true, percentual_forma: 0,
		vendedor: {
			codigo: num(vendedor), nome: texto(vend.nome_vendedor), saldo: r2(vend.SALDO_CONTA_CORRENTE), limite: r2(Math.abs(num(vend.LIMITE_CONTA_CORRENTE_NEGATIVO))),
			grava_negativo: sim(vend.GRAVAR_ORCAMENTO_SALDO_NEGATIVO),
		},
	};
	if (!ctx.usa) return ctx;
	ctx.tabelas = await tabelasDaEmpresa(e, num(filial), t);
	// Orçamento ainda sem transação: conta como venda comum, que gera financeiro
	if (num(transacao)) {
		const [tr] = await opcional(`SELECT GERA_FINANCEIRO gera_financeiro, BRINDE_CONTA_CORRENTE_VENDEDOR brinde FROM ${b.PRI()}.transacoes
			WHERE CODIGO = :transacao ORDER BY (FILIAL = :filial) DESC LIMIT 1`, { transacao: num(transacao), filial: num(filial) }, t);
		if (tr) Object.assign(ctx, { brinde: sim(tr.brinde), financeiro: sim(tr.gera_financeiro) });
		if ('UTILIZAR_TODAS_TRANSACOES_CCV' in e && !sim(e.UTILIZAR_TODAS_TRANSACOES_CCV)) {
			// A série só é escolhida ao faturar: basta a transação estar na lista da empresa
			const [x] = await opcional(`SELECT ID FROM ${b.PRI()}.transacao_ccv WHERE EMPRESA_ID = :filial AND TRANSACAO_ID = :transacao LIMIT 1`, { filial: num(filial), transacao: num(transacao) }, t);
			ctx.lanca = !!x;
		}
		if (ctx.brinde && !sim(e.CCV_BRINDES)) ctx.lanca = false;
	}
	const [d] = ctx.financeiro ? await opcional(`SELECT PERCENTUAL_DESCONTO p FROM ${b.PRI()}.descont_conta_corrente_vendedor WHERE EMPRESA_ID = :filial AND FORMA_PAGAMENTO_ID = :forma ORDER BY ID LIMIT 1`,
		{ filial: num(filial), forma: num(forma) }, t) : [];
	ctx.percentual_forma = num(d && d.p);
	return ctx;
}

/** `produtos` = total bruto dos produtos (base do desconto da forma de pagamento, como no lançamento). */
function movimento(ctx, { itens, frete = 0, produtos = 0 }) {
	if (!ctx.lanca) return { venda: 0, frete: 0, pedido: 0, desconto_forma: 0 };
	const e = ctx.empresa;
	const usados = itens.filter((i) => entra(i) && (!ctx.tabelas || ctx.tabelas.has(num(i.tabela_preco))));
	const v = calculo.venda({
		itens: usados, brinde: ctx.brinde, percentualDesconto: num(e.CCV_PERCENTUAL_DESCONTO),
		brutoVenda: sim(e.CCV_CALCULAR_VALOR_BRUTO_VENDA), brutoItem: sim(e.CCV_CALCULAR_VALOR_BRUTO_ITEM),
	});
	const venda = v.movimento === 'DEBITO' ? -v.valor : v.valor;
	const doFrete = sim(e.CCV_FRETE) ? r2(frete) : 0;
	return { venda, frete: doFrete, pedido: r2(venda + doFrete), desconto_forma: r2(num(produtos) * (ctx.percentual_forma / 100)) };
}

const alemDoLimite = (ctx, saldo) => saldo < 0 && r2(Math.abs(saldo)) > ctx.vendedor.limite;

/**
 * Com o vendedor além do limite, a venda abaixo do valor mínimo ou com o frete acima do limite (%) só sai FOB. O desktop
 * comparava a fração (0,05) com o percentual (4) e a segunda condição quase nunca valia. `total` = total geral.
 */
function exigeFob(ctx, { modalidade, total, frete }) {
	const e = ctx.empresa;
	if (!ctx.usa || !ctx.ativa || !sim(e.CCV_VALIDAR_FRETE_FOB) || !alemDoLimite(ctx, ctx.vendedor.saldo)) return '';
	if (SEM_FRETE_DA_EMPRESA.includes(texto(modalidade).toUpperCase() || 'S')) return '';
	const semFrete = r2(num(total) - num(frete));
	if (semFrete < num(e.CCV_VALOR_MINIMO_ISENCAO_FRETE)) return 'minimo';
	return num(frete) > 0 && (semFrete <= 0 || (num(frete) / semFrete) * 100 > num(e.CCV_PERCENTUAL_LIMITE_FRETE) + 0.0000001) ? 'percentual' : '';
}

module.exports = { contexto, movimento, lerItens, entra, alemDoLimite, exigeFob };
