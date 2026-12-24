/*
 * Contas da conta corrente do vendedor ao faturar (SAX desktop: FINANCEIRO/objetos/uContaCorrenteVendedorUtils.pas,
 * getItemLancamentoCalculado, getSaldoFrete e LancarFaturamento), sem banco. O desktop faz as contas com o tipo
 * Currency (4 casas) e o banco guarda 2: `cur` repete o arredondamento de cada passo, para o valor ser o mesmo.
 * Diferenças de propósito (docs/conta_corrente_vendedor/01_aprovacao_e_faturamento.md):
 *   - item sem preço de tabela fica de fora (o desktop daria crédito do valor inteiro da venda);
 *   - na devolução, a quantidade devolvida usa a mesma unidade do lançamento (÷ FATOR_QTDE) e o produto repetido na nota
 *     de origem consome cada linha uma vez (o desktop achava sempre a primeira);
 *   - o crédito aprovado no pedido entra na proporção da quantidade faturada (o desktop repetia o total em cada nota).
 */

const num = (v) => Number(v) || 0;
const arred = (v, casas) => {
	const f = 10 ** casas;
	const x = num(v) * f;
	return (Math.sign(x) * Math.round(Math.abs(x) + 1e-7)) / f || 0;
};
const cur = (v) => arred(v, 4);
const r2 = (v) => arred(v, 2);

/** Item do lançamento: preço de tabela e vendido na unidade base, diferença e o desconto (%) sobre a diferença a favor. */
function calcularItem(i, percentualDesconto = 0) {
	const fatorValor = num(i.fator_val) || 1;
	const quantidade = cur(num(i.quantidade) / (num(i.fator_qtde) || 1));
	const tabela = cur(cur(i.preco_tabela) * fatorValor);
	let vendido = cur(cur(i.unitario) * fatorValor);
	if (num(i.desconto) > 0 && quantidade) vendido = cur(vendido - num(i.desconto) / quantidade);
	const diferenca = cur(vendido - tabela);
	const desconto = diferenca > 0 ? cur(diferenca * (num(percentualDesconto) / 100) * quantidade) : 0;
	return { produto: num(i.produto), tabela_preco: num(i.tabela_preco), quantidade, tabela, vendido, diferenca, desconto };
}

/** Movimento e valor (sempre positivo) a partir do valor com sinal. */
const movimento = (valor) => ({ movimento: valor < 0 ? 'DEBITO' : 'CREDITO', valor: r2(Math.abs(valor)) });

/**
 * Lançamento da nota de saída: crédito do que foi vendido acima da tabela menos o que foi abaixo e o desconto (%); no
 * brinde, débito do valor dos itens. Devolve { movimento, valor, itens, semTabela } (valor 0 = nada a lançar).
 * p: { itens, brinde, percentualDesconto, brutoVenda, brutoItem }.
 */
function venda({ itens, brinde = false, percentualDesconto = 0, brutoVenda = false, brutoItem = false }) {
	const semTabela = brinde ? [] : itens.filter((i) => !(num(i.preco_tabela) > 0));
	const usados = itens.filter((i) => !semTabela.includes(i));
	const calculados = usados.map((i) => calcularItem({ ...i, desconto: brutoItem ? 0 : i.desconto }, percentualDesconto));
	let total = 0;
	for (const i of calculados) {
		if (brinde) total = cur(total - cur(i.vendido * i.quantidade));
		else total = cur(total + cur(i.diferenca * i.quantidade) - i.desconto);
	}
	// "Calcular sobre o valor bruto de venda": o valor inteiro dos itens (só sem o "valor bruto do item", como o desktop;
	// o brinde continua débito: no desktop virava crédito)
	if (brutoVenda && !brutoItem && !brinde) total = usados.reduce((s, i) => cur(s + cur(cur(i.unitario) * cur(i.quantidade))), 0);
	return { ...movimento(total), itens: calculados, semTabela };
}

/**
 * Lançamento da devolução: desfaz, pelos itens devolvidos, o que a nota de origem lançou. `origem` = itens lançados da
 * nota devolvida ({ produto, tabela_preco, quantidade, tabela, vendido, desconto }).
 */
function devolucao({ itens, origem, entrada = true, transacaoDevolucao = true }) {
	const saldo = origem.map((o) => ({ ...o, resta: num(o.quantidade) }));
	const lancados = [];
	let total = 0;
	for (const i of itens) {
		let falta = cur(num(i.quantidade) / (num(i.fator_qtde) || 1));
		for (const o of saldo) {
			if (falta <= 0) break;
			if (num(o.produto) !== num(i.produto) || o.resta <= 0) continue;
			const quantidade = cur(Math.min(falta, o.resta));
			falta = cur(falta - quantidade);
			o.resta = cur(o.resta - quantidade);
			const diferenca = cur(num(o.vendido) - num(o.tabela));
			const desconto = diferenca > 0 && num(o.quantidade) ? cur((num(o.desconto) / num(o.quantidade)) * quantidade) : 0;
			total = cur(total + cur(diferenca * quantidade) - desconto);
			lancados.push({ produto: num(o.produto), tabela_preco: num(o.tabela_preco), quantidade, tabela: num(o.tabela), vendido: num(o.vendido), diferenca, desconto });
		}
	}
	const debito = (total < 0 && !entrada) || (total > 0 && entrada) || (total < 0 && entrada && !transacaoDevolucao);
	return { movimento: debito ? 'DEBITO' : 'CREDITO', valor: r2(Math.abs(total)), itens: lancados };
}

/** Frete do conhecimento cobrado do vendedor: abaixo do valor mínimo de isenção, inteiro; acima, o que passa do limite (%). */
function freteConhecimento({ produtos, frete, minimoIsencao, percentualLimite }) {
	if (num(minimoIsencao) >= num(produtos)) return cur(frete);
	return cur(num(frete) - num(produtos) * (num(percentualLimite) / 100));
}

/**
 * Crédito aprovado no pedido que cabe a esta nota, por item, na proporção da quantidade faturada. Pela diferença dos
 * acumulados, a soma das notas é exatamente o crédito do item. linhas: { produto, tabela_preco, valor, quantidade
 * (pedida), faturada_nota, faturada_total (já com esta nota) }.
 */
function creditoDoPedido(linhas) {
	const itens = [];
	for (const l of linhas) {
		const pedida = num(l.quantidade);
		if (!(num(l.valor) > 0) || !(pedida > 0) || !(num(l.faturada_nota) > 0)) continue;
		const ate = Math.min(1, num(l.faturada_total) / pedida);
		const antes = Math.min(1, Math.max(0, num(l.faturada_total) - num(l.faturada_nota)) / pedida);
		const valor = r2(r2(num(l.valor) * ate) - r2(num(l.valor) * antes));
		if (valor > 0) itens.push({ produto: num(l.produto), tabela_preco: num(l.tabela_preco), quantidade: 1, tabela: 0, vendido: valor, desconto: 0 });
	}
	return { valor: r2(itens.reduce((s, i) => s + i.vendido, 0)), itens };
}

module.exports = { cur, r2, calcularItem, venda, devolucao, freteConhecimento, creditoDoPedido };
