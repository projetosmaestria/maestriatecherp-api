const { cur, r2, calcularItem } = require('./faturamento_calculo');

/*
 * Contas da aprovação do pedido pela conta corrente do vendedor (464.11; SAX desktop:
 * _Shared/uFrmAprovacaoContaCorrenteVendedor.pas), sem banco. O crédito de cada item vai de zero até o que o item gera de
 * débito ao faturar: a mesma conta do lançamento (faturamento_calculo.js), para a janela mostrar o que vai acontecer.
 */

const num = (v) => Number(v) || 0;
const moeda = (v) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TOLERANCIA = 0.005;

// Por que o item não recebe crédito (o texto aparece na janela)
const MOTIVOS = {
	sem_tabela: 'Sem preço de tabela',
	tabela_fora: 'Tabela de preço fora da conta corrente',
	faturado: 'Item já faturado',
	acima: 'Vendido pelo preço de tabela ou acima',
};

/**
 * Item do pedido na janela: { id, tabela, venda, diferenca, limite, motivo }. Valores do total do item; `limite` é o
 * maior crédito (0 com `motivo`). p: { percentualDesconto, brutoItem, tabelas (Set ou null = todas) }.
 */
function item(i, { percentualDesconto = 0, brutoItem = false, tabelas = null } = {}) {
	const c = calcularItem({ ...i, desconto: brutoItem ? 0 : i.desconto }, percentualDesconto);
	const quantidade = num(i.quantidade);
	const base = {
		id: num(i.id), produto: num(i.produto), quantidade, preco_tabela: num(i.preco_tabela), unitario: num(i.unitario), desconto: r2(i.desconto),
		tabela: r2(cur(num(i.preco_tabela) * quantidade)), venda: r2(cur(num(i.unitario) * quantidade) - num(i.desconto)),
	};
	if (!(num(i.preco_tabela) > 0)) return { ...base, diferenca: 0, limite: 0, motivo: 'sem_tabela' };
	if (tabelas && !tabelas.has(num(i.tabela_preco))) return { ...base, diferenca: 0, limite: 0, motivo: 'tabela_fora' };
	const diferenca = r2(cur(cur(c.diferenca * c.quantidade) - c.desconto));
	if (diferenca >= 0) return { ...base, diferenca, limite: 0, motivo: 'acima' };
	if (quantidade > 0 && num(i.faturada) >= quantidade - 0.0000001) return { ...base, diferenca, limite: 0, motivo: 'faturado' };
	return { ...base, diferenca, limite: r2(-diferenca), motivo: '' };
}

/** Saldo que o pedido leva para a conta corrente: a soma das diferenças e, se a empresa mostra, o frete. */
const saldoDoPedido = (itens, frete = 0) => r2(itens.reduce((s, i) => s + i.diferenca, 0) + num(frete));

/** Lucro (%) sobre o preço de tabela, depois do custo e do crédito; null sem preço de tabela. */
function margem(itens, custo, credito = 0) {
	const tabela = itens.reduce((s, i) => s + i.tabela, 0);
	return tabela > 0 ? r2(((tabela - num(custo) - num(credito)) / tabela) * 100) : null;
}

/** Créditos enviados pela tela conferidos com o limite de cada item. Devolve { creditos: [{ id, valor }], total, erros }. */
function conferirCreditos(enviados, itens) {
	const porId = new Map(itens.map((i) => [i.id, i]));
	const vistos = new Set();
	const creditos = [];
	const erros = [];
	for (const e of Array.isArray(enviados) ? enviados : []) {
		const id = num(e && e.id);
		const valor = Number(e && e.valor);
		const i = porId.get(id);
		if (!i || vistos.has(id)) { erros.push('Os itens do pedido mudaram. Feche a janela e abra de novo.'); break; }
		vistos.add(id);
		if (!Number.isFinite(valor) || valor < 0) { erros.push(`Crédito inválido no produto ${i.produto}.`); continue; }
		if (!(r2(valor) > 0)) continue;
		if (valor > i.limite + TOLERANCIA) {
			erros.push(i.motivo ? `O produto ${i.produto} não recebe crédito: ${MOTIVOS[i.motivo].toLowerCase()}.` : `O crédito do produto ${i.produto} vai até R$ ${moeda(i.limite)}.`);
			continue;
		}
		creditos.push({ id, valor: r2(valor) });
	}
	const total = r2(creditos.reduce((s, c) => s + c.valor, 0));
	if (!erros.length && !(total > 0)) erros.push('Informe o crédito de ao menos um item.');
	return { creditos, total, erros };
}

/**
 * Mudou produto, unidade, quantidade, preço (de venda ou de tabela) ou desconto de algum item? Folga do arredondamento do
 * formulário (unitário com 4 casas e o rateio do desconto geral). Listas de { sequencia, produto, item_unid, ... }.
 */
function itensMudaram(antes, depois) {
	if (antes.length !== depois.length) return true;
	const porSeq = new Map(depois.map((i) => [num(i.sequencia), i]));
	const longe = (a, d, folga) => Math.abs(num(a) - num(d)) > folga;
	return antes.some((a) => {
		const d = porSeq.get(num(a.sequencia));
		return !d || num(d.produto) !== num(a.produto) || num(d.item_unid) !== num(a.item_unid) || longe(a.quantidade, d.quantidade, 0.00001)
			|| longe(a.unitario, d.unitario, 0.0001) || longe(a.preco_tabela, d.preco_tabela, 0.0001) || longe(a.desconto, d.desconto, 0.011);
	});
}

module.exports = { MOTIVOS, item, saldoDoPedido, margem, conferirCreditos, itensMudaram };
