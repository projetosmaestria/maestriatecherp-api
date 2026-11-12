const { num, arred } = require('../numero');

/*
 * Rateio dos valores do cabeçalho entre os itens (levantamento 02_produtos_tela.md, seções 4.2 e 4.3).
 *
 * - Desconto do cabeçalho (edtTotDescProdutoExit, NF.pas:47191): proporcional ao valor dos produtos do item,
 *   TRUNCADO no centavo; o último item recebe a sobra.
 * - Frete, seguro e outras despesas (TotalizaProd, NF.pas:18140-18236): proporcional ao líquido do item
 *   (produtos − desconto), ARREDONDADO em 2 casas; o último item recebe a sobra. Aduaneiras e IOF ficam como hoje
 *   (decisão 13: fora das bases), rateados pela mesma função quando o chamador precisar.
 *
 * Contas em centavos inteiros (sem percentual intermediário em ponto flutuante).
 *
 * Diferenças do desktop (defeitos D-03 e D-04):
 * - Só os itens que entram no total participam (o chamador passa só eles); o desktop rateava frete também para
 *   cortesia/garantia sem custo e jogava a sobra na última LINHA, mesmo fora do total ou com valor zero.
 * - A sobra vai para o último item com valor > 0, e a soma dos itens é sempre igual ao valor do cabeçalho.
 * - O desconto truncado em centavos exatos (o desktop truncava `TOT × PercDesc` em ponto flutuante e podia perder
 *   1 centavo a mais por item).
 * - A trava do preço mínimo (TOTMIN) do desconto não é aplicada aqui: é validação comercial do pedido, não tributária.
 */

const centavos = (v) => Math.round(arred(v, 2) * 100);

/** Índice do último item com base > 0 (−1 se nenhum). */
function ultimoPositivo(bases) {
	for (let i = bases.length - 1; i >= 0; i -= 1) if (bases[i] > 0) return i;
	return -1;
}

/**
 * Rateia `valor` proporcionalmente às `bases` (em R$), com a sobra no último item de base > 0.
 * @param {number[]} bases base de cada item
 * @param {number} valor valor do cabeçalho
 * @param {'arredondar'|'truncar'} modo como cada parcela vira centavos
 * @returns {number[]} parcela de cada item (R$, 2 casas)
 */
function ratear(bases, valor, modo = 'arredondar') {
	const lista = (bases || []).map((b) => centavos(num(b)));
	const total = centavos(valor);
	const partes = lista.map(() => 0);
	if (!lista.length || total === 0) return partes;
	const soma = lista.reduce((s, b) => s + (b > 0 ? b : 0), 0);
	const ultimo = ultimoPositivo(lista);
	// Sem base positiva: tudo no último item (como o desktop quando o líquido é ≤ 0)
	if (soma <= 0 || ultimo < 0) {
		partes[partes.length - 1] = total;
		return partes.map((c) => c / 100);
	}
	// Inteiros (BigInt) para a divisão ser exata: parte = total × base ÷ soma, truncada ou meio para cima
	const T = BigInt(Math.abs(total));
	const S = BigInt(soma);
	const sinal = total < 0 ? -1 : 1;
	let acumulado = 0;
	for (let i = 0; i < lista.length; i += 1) {
		if (i === ultimo || !(lista[i] > 0)) continue;
		const produto = T * BigInt(lista[i]);
		let parte = produto / S; // truncado
		if (modo !== 'truncar' && (produto % S) * 2n >= S) parte += 1n;
		partes[i] = sinal * Number(parte);
		acumulado += partes[i];
	}
	partes[ultimo] = total - acumulado;
	return partes.map((c) => c / 100);
}

/**
 * Desconto do cabeçalho por item: truncado no centavo, sobra no último item com valor > 0.
 * @param {number[]} valoresProdutos vProd de cada item
 * @param {number} desconto desconto total informado no cabeçalho
 */
function ratearDesconto(valoresProdutos, desconto) {
	return ratear(valoresProdutos, desconto, 'truncar');
}

/**
 * Frete, seguro, outras despesas (ou aduaneiras/IOF) por item: proporcional ao líquido, arredondado, sobra no último.
 * @param {number[]} liquidos produtos − desconto de cada item
 * @param {number} valor valor do cabeçalho
 */
function ratearDespesa(liquidos, valor) {
	return ratear(liquidos, valor, 'arredondar');
}

module.exports = { ratear, ratearDesconto, ratearDespesa };
