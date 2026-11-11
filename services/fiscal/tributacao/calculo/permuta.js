const { num, arred } = require('../numero');
const rateio = require('./rateio');

/*
 * Permuta / troca (etapa 4): o cliente entrega mercadoria (itens "Outros – Entrada", Grid6 do NF.pas) como parte do
 * pagamento de uma venda. Funções puras; a orquestração (duas chamadas de produtos.js) fica em ../permuta.js.
 *
 * Como o desktop faz (levantamento 05_cabecalho_gravacao_testes.md, seção 2; NF.pas TotalizaTroc l. 17562, TotalizaNF
 * l. 19467-19511, edtTotalFatur_EChange l. 42451):
 * - A transação escolhida é a de permuta (TIPO 'P'); TRANS_PERMUTA aponta a transação da venda (nota principal). A
 *   entrada é gravada numa segunda nota (NotaEntPerm) com a transação de permuta.
 * - TotalizaTroc: soma total e desconto dos itens de troca, rateia o frete, o seguro e as outras despesas DA VENDA pelos
 *   itens de troca (sobra no último) e, com "tributos na entrada" (transacoes.TRIBUT), calcula por item IPI, ICMS
 *   (base × incidência + IPI), diferimento, ST por MVA ou CTM e PIS/COFINS (base = total − desconto + despesas com
 *   FRETE_COFINS), acumulando PIS/COFINS retidos (RETER_VALOR).
 * - TotalizaNF: total da entrada = IPI + ST + seguro da entrada + outras da entrada + frete da troca + (produtos −
 *   desconto) − (INSS + IRRF da troca) − PIS/COFINS retidos (se não passarem do total); crédito = total da entrada −
 *   total da venda, quando positivo.
 * - TOTAL_ENTRADA_DESCONTO_PERMUTA = 'S': o total da entrada vira desconto nos itens da venda, proporcional ao valor de
 *   cada item (DESCONTO_PERMUTA_PRODUTO), sem arredondar por item e sem sobra no último.
 *
 * Aqui (o que o levantamento 05 recomendou, "No Node"): a permuta são DUAS operações no mesmo cálculo — a venda normal e
 * uma entrada com origem = cliente e destino = empresa, com a transação de permuta e frete/seguro/outras próprios — e a
 * entrada usa exatamente o mesmo cálculo de item das outras entradas (calculo/item.js).
 *
 * Diferenças do desktop (defeitos 1 a 11 do levantamento 05, seção 2; lista para a equipe do desktop):
 * 1. Origem e destino da entrada invertidos (a mercadoria vem do cliente); consumidor final 'N' (a empresa recebe).
 * 2. Frete, seguro e outras da entrada são os da própria entrada (rateados entre os itens de troca), os mesmos que
 *    entram no total da entrada; o desktop rateava os da venda e somava os da entrada no total.
 * 3. Totais da entrada recalculados do zero a cada chamada (o desktop acumulava VALOR_ICMS_TROC e BASE_TROCA).
 * 4. ST da entrada somada na entrada (o desktop somava na ST da venda e deixava a da troca sempre 0).
 * 5. ST, IPI e "subtrair desconto" lidos do próprio item de troca (o desktop lia a linha da venda, Grid2).
 * 6. ICMS a subtrair e CTM como nas outras entradas (sem a base sobrescrita nem o IPI sem cálculo).
 * 7. IPI do item de troca pela regra de IPI, sem exigir regime normal e consumidor final.
 * 8. PIS/COFINS com o ICMS fora da base (decisão 4) e retenção de CSLL pela regra.
 * 9. Tributos da entrada por item, prontos para o mvto_tributos da nota de entrada (gravação: etapa 5).
 * 10. Desconto da permuta rateado em centavos (truncado, sobra no último item com valor), nunca maior que o líquido da
 *     venda; o crédito é o que sobra da entrada depois do desconto. O desktop podia descontar mais que o item e, com o
 *     total da entrada como desconto, ainda calculava o crédito sobre a venda já descontada.
 * 11. A entrada usa o ID da transação de permuta no IBS/CBS (o desktop sobrescrevia com o da venda, l. 36304).
 * Total da entrada = total da nota da entrada (a mesma fórmula da venda: inclui FCP-ST somado, ICMS recolhido,
 * desoneração e PIS/COFINS "somar no total", que o desktop não somava) − PIS/COFINS retidos − INSS − IRRF.
 */

const letra = (v, padrao) => {
	const t = String(v === null || v === undefined ? '' : v).trim().toUpperCase();
	return t ? t.charAt(0) : padrao;
};

/**
 * Cabeçalho da entrada da permuta a partir do cabeçalho da venda (pura): parceiro como origem, empresa como destino.
 * @param {object} ctxVenda cabeçalho da venda (contexto.montarCabecalho)
 * @param {object} transacao linha de `transacoes` da permuta (ID, CODIGO, TIPO, TRIBUT, TRANSF_IMPOSTOS)
 * @returns {object} cabeçalho no mesmo formato de contexto.montarCabecalho
 */
function cabecalhoEntrada(ctxVenda, transacao = {}) {
	const parceiro = ctxVenda.invertida ? ctxVenda.origem : ctxVenda.destino;
	const empresa = ctxVenda.invertida ? ctxVenda.destino : ctxVenda.origem;
	return {
		...ctxVenda,
		transacao: {
			id: Number(transacao.ID) || 0,
			codigo: Number(transacao.CODIGO) || 0,
			tipo: letra(transacao.TIPO, 'P'),
			entSai: 'E',
			cliFor: letra(transacao.CLI_FOR, ctxVenda.tipoParceiro || 'C'),
			calculaTributos: letra(transacao.TRIBUT, 'S') === 'S',
			impostosDigitados: letra(transacao.TRANSF_IMPOSTOS, 'N') === 'S',
		},
		invertida: true,
		os783: false,
		origem: parceiro,
		destino: empresa,
		consumidorFinal: 'N',
		presencialSemFrete: false,
		ufDestinoEfetiva: empresa.uf,
		interestadual: parceiro.uf !== '' && empresa.uf !== '' && parceiro.uf !== empresa.uf,
		importacao: parceiro.uf === 'EX',
		exportacao: false,
	};
}

/**
 * Desconto da permuta nos itens da venda (TOTAL_ENTRADA_DESCONTO_PERMUTA): o total da entrada, limitado ao líquido da
 * venda, rateado pelo líquido de cada item (truncado no centavo, sobra no último item com valor). Pura.
 * @param {number[]} liquidos líquido (valor − desconto) de cada item da venda
 * @param {number} totalEntrada total da entrada
 * @returns {{ total: number, partes: number[] }}
 */
function descontoPermuta(liquidos, totalEntrada) {
	const soma = arred((liquidos || []).reduce((s, v) => s + Math.max(0, num(v)), 0));
	const total = arred(Math.max(0, Math.min(num(totalEntrada), soma)));
	return { total, partes: rateio.ratearDesconto((liquidos || []).map((v) => Math.max(0, num(v))), total) };
}

/**
 * Total da entrada e crédito da permuta (pura).
 * @param {object} p
 * @param {object} p.totaisEntrada totais de calculo/totais.calcularTotais da entrada
 * @param {number} p.totalVenda total da nota de venda (já com o desconto da permuta, se houver)
 * @param {number} [p.descontoAplicado] parte da entrada usada como desconto na venda
 * @param {number} [p.inss] INSS retido da troca; @param {number} [p.irrf] IRRF retido da troca
 * @returns {{ totalEntrada: number, retencoes: number, credito: number }}
 */
function totaisPermuta({ totaisEntrada, totalVenda, descontoAplicado = 0, inss = 0, irrf = 0 }) {
	const t = totaisEntrada || {};
	const bruto = num(t.totalNota);
	const retidos = arred(num(t.pisRetido) + num(t.cofinsRetido));
	// OS 757_2: PIS/COFINS retidos saem só se não passarem do total
	const pisCofins = retidos > 0 && retidos <= bruto ? retidos : 0;
	const retencoes = arred(pisCofins + num(inss) + num(irrf));
	const totalEntrada = arred(bruto - retencoes);
	const credito = descontoAplicado > 0
		? arred(Math.max(0, totalEntrada - num(descontoAplicado)))
		: arred(Math.max(0, totalEntrada - num(totalVenda)));
	return { totalEntrada, retencoes, credito };
}

module.exports = { cabecalhoEntrada, descontoPermuta, totaisPermuta };
