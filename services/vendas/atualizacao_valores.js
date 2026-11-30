/*
 * "Atualizar custos e valores do orçamento" (017.70; desktop ORCAMENTOS.pas ppAtualizarCustosPrecosClick 4462 e
 * _Shared/objetos/uAtualizacaoValoresOrcamento.pas): contas puras, sem banco, usadas por
 * controllers/vendas/pedido_venda_valores.js. O preço novo vem do serviço único de preços (services/precos/venda.js:
 * tabela do item, promoção e a validade dela, índice, unidade, cliente e forma de pagamento) e o custo do cadastro
 * (services/vendas/custo_item_venda.js).
 *
 * Regras (decisões do lançamento de orçamento, docs/vendas_orcamento_comparacao/decisoes.md, etapa 2 item 4):
 *   - o unitário vai ao preço do cliente; manter o preço atual de um item (diferente do preço do cliente) exige 017.61;
 *   - o % de desconto do item fica quando cabe no novo mínimo; quando não cabe vai ao máximo permitido, e nunca abaixo
 *     do desconto automático (cliente, forma, produto do cliente); quem tem 017.14 não tem mínimo;
 *   - item padronizado e item sem preço na tabela mantêm o preço (o desktop também não mexe no padronizado);
 *   - o custo do item (CUSTO_MEDIO e ULT_CUSTO por unidade vendida) vem do cadastro atual;
 *   - empresas.ATUALIZA_PRECO_ORCAMENTO_PEDIDO e ATUALIZA_CUSTO_ORCAMENTO_PEDIDO: NUNCA (não muda), SEMPRE (muda),
 *     PERGUNTAR (a tela pergunta, como o desktop).
 */

const num = (v) => Number(v) || 0;
const arred = (v, casas = 2) => Math.round((num(v) + Number.EPSILON) * (10 ** casas)) / (10 ** casas);
const limitar = (v, min, max) => Math.max(min, Math.min(max, v));
const OPCOES_PARAMETRO = ['NUNCA', 'SEMPRE', 'PERGUNTAR'];

/** Valor do parâmetro da empresa (NUNCA | SEMPRE | PERGUNTAR; vazio ou outro = SEMPRE, o padrão do desktop). */
function regraParametro(v) {
	const t = String(v || '').trim().toUpperCase();
	return OPCOES_PARAMETRO.includes(t) ? t : 'SEMPRE';
}

/** O que a atualização faz com a escolha da tela: NUNCA nunca; SEMPRE sempre; PERGUNTAR conforme a escolha (padrão sim). */
function decidir(regra, escolha) {
	if (regra === 'NUNCA') return false;
	if (regra === 'SEMPRE') return true;
	return escolha === undefined || escolha === null || escolha === '' ? true : escolha === true || escolha === 'S';
}

/**
 * Novo valor de um item.
 * @param {object} e
 * @param {{quantidade:number, unitario:number, desconto:number, custo_medio?:number, ult_custo?:number, padronizado?:boolean}} e.atual
 * @param {object|null} e.preco  resultado de venda.js (produto(): unitario, desconto_perc, minimo_unitario, sem_preco, promocao...)
 * @param {{custo_medio:number, ult_custo:number}|null} e.custo  custo do cadastro por unidade vendida
 * @param {boolean} e.precos  atualizar o preço
 * @param {boolean} e.custos  atualizar o custo
 * @param {boolean} e.manter  manter o preço atual deste item (017.61)
 * @param {boolean} e.semMinimo  017.14 (sem preço mínimo)
 * @param {number} [e.casas]  casas do unitário
 */
function novoItem(e) {
	const a = e.atual || {};
	const q = num(a.quantidade);
	const casas = limitar(parseInt(e.casas, 10) || 2, 2, 7);
	const brutoAntes = arred(q * num(a.unitario));
	const percAntes = brutoAntes > 0 ? (num(a.desconto) / brutoAntes) * 100 : 0;
	const p = e.preco || null;
	const avisos = [];
	let unitario = num(a.unitario);
	let motivoMantido = '';
	if (e.precos) {
		if (a.padronizado) motivoMantido = 'item padronizado: o preço fica o do padronizado';
		else if (!p || p.sem_preco) motivoMantido = 'sem preço na tabela: o preço fica como está';
		else if (e.manter) motivoMantido = 'preço mantido a seu pedido';
		else unitario = num(p.unitario);
	}
	if (motivoMantido) avisos.push(motivoMantido);
	const mudouPreco = Math.abs(unitario - num(a.unitario)) > 0.5 * (10 ** -casas);

	let desconto = num(a.desconto);
	let percDepois = percAntes;
	if (mudouPreco) {
		const bruto = arred(q * unitario);
		let perc = percAntes;
		// Desconto máximo em % do unitário (o mínimo já embute os descontos automáticos); 017.14 não tem mínimo
		if (!e.semMinimo && p && num(p.minimo_unitario) > 0 && unitario > 0) {
			const maximo = limitar((1 - (num(p.minimo_unitario) / unitario)) * 100, 0, 100);
			if (perc > maximo + 0.0001) {
				avisos.push(`desconto de ${perc.toFixed(2).replace('.', ',')}% passava do mínimo: ficou em ${maximo.toFixed(2).replace('.', ',')}%`);
				perc = maximo;
			}
		}
		if (p && num(p.desconto_perc) > perc) perc = num(p.desconto_perc);
		percDepois = perc;
		desconto = arred(bruto * (perc / 100));
		// Arredondamento: o líquido nunca fica abaixo do mínimo por causa dos centavos
		if (!e.semMinimo && p && num(p.minimo_unitario) > 0) {
			const minimoTotal = arred(num(p.minimo_unitario) * q);
			if (arred(bruto - desconto) < minimoTotal) desconto = Math.max(0, arred(bruto - minimoTotal));
		}
		if (p && p.promocao) avisos.push(`preço de promoção${p.promocao_validade ? ` até ${p.promocao_validade.split('-').reverse().join('/')}` : ''}`);
	}
	const custo = e.custos && e.custo ? e.custo : { custo_medio: num(a.custo_medio), ult_custo: num(a.ult_custo) };
	const mudouCusto = Math.abs(num(custo.custo_medio) - num(a.custo_medio)) > 0.0000001 || Math.abs(num(custo.ult_custo) - num(a.ult_custo)) > 0.0000001;
	const totalAntes = arred(brutoAntes - num(a.desconto));
	const totalDepois = arred(arred(q * unitario) - desconto);
	return {
		unitario_antes: num(a.unitario), unitario: arred(unitario, casas), preco_cliente: p && !p.sem_preco ? num(p.unitario) : null,
		desconto_antes: num(a.desconto), desconto, desconto_perc_antes: arred(percAntes), desconto_perc: arred(mudouPreco ? percDepois : percAntes),
		total_antes: totalAntes, total: totalDepois,
		custo_medio_antes: num(a.custo_medio), custo_medio: num(custo.custo_medio), ult_custo_antes: num(a.ult_custo), ult_custo: num(custo.ult_custo),
		muda_preco: mudouPreco, muda_custo: mudouCusto, pode_manter: !!p && !p.sem_preco && !a.padronizado && Math.abs(num(p.unitario) - num(a.unitario)) > 0.5 * (10 ** -casas),
		avisos,
	};
}

/**
 * Parcelas na proporção do novo total (mesmos vencimentos e tipos de recebimento), a sobra dos centavos na última,
 * como o desktop ("Atualizar Parcelas": a diferença vai para as parcelas). Devolve a lista com `mudou`.
 */
function parcelasProporcionais(parcelas, total) {
	const lista = (parcelas || []).map((p) => ({ ...p, valor: num(p.valor) }));
	const soma = arred(lista.reduce((t, p) => t + p.valor, 0));
	const novo = arred(total);
	if (!lista.length) return Object.assign([], { mudou: false });
	if (Math.abs(soma - novo) < 0.005) return Object.assign(lista, { mudou: false });
	let resto = novo;
	const saida = lista.map((p, i) => {
		const valor = i === lista.length - 1 ? arred(resto) : arred(soma > 0 ? novo * (p.valor / soma) : novo / lista.length);
		resto = arred(resto - valor);
		return { ...p, valor };
	});
	return Object.assign(saida, { mudou: true });
}

module.exports = { regraParametro, decidir, novoItem, parcelasProporcionais };
