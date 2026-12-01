const { num, arred, somar } = require('../numero');
const ibsCbsCalc = require('./ibscbs');

/*
 * Totais da nota a partir dos itens de produto (como TotalizaProd/TotalizaNF da tela e o grupo ICMSTot da NF-e;
 * levantamento 02_produtos_tela.md, seção 6, e 03_tributos_nfe.md, seções 11 e 12.5). Pura.
 *
 * Cada total é a soma dos valores dos itens, já arredondados (nada é recalculado no total). Total da nota:
 *   produtos − descontos + frete + seguro + outras + IPI + IPI devolvido + ST + FCP-ST (itens cuja regra de FCP manda
 *   somar) + ICMS recolhido − ICMS desonerado (com "reter desoneração") + PIS/COFINS dos itens marcados "somar no total"
 * Não entram: DIFAL, FCP próprio, FCP do destino, II (já está no valor do item quando "II incide no total"),
 * monofásico, aduaneiras, IOF, Siscomex e AFRMM (questão fiscal 13; somados em `importacao`), IBS/CBS (informativos em 2026).
 * Importação com "total da nota = base do ICMS" (etapa 4, importacao.js): cada item marcado entra no total pela sua base
 * do ICMS (`item.total`), os demais pela fórmula acima. PIS/COFINS retidos dos produtos (regra com "reter valor",
 * OS 757_2) vêm em `pisRetido`/`cofinsRetido` e só saem do total da nota em `calcularTotalNota` (com os serviços).
 *
 * Diferenças do desktop:
 * - Desoneração subtraída uma vez, e sempre igual à soma dos itens atuais (D-11, D-12); base de ICMS e DIFAL da nota
 *   não são zerados por causa de um item desonerado (D-09).
 * - FCP-ST somado por item (D-15: o desktop decidia pela legenda do último item e por "algum item manda somar").
 * - PIS/COFINS somados só dos itens marcados (D-20).
 * - Base do ICMS = soma das bases dos itens (defeito 11: o desktop somava a base de item sem ICMS).
 * - ST da nota = soma das ST líquidas (decisão 1; defeito 24).
 * - Crédito do Simples: frase dos dados adicionais por alíquota, para acrescentar às observações (defeito 21: o desktop
 *   substituía DADOS5 e usava a alíquota do último item).
 */

const formatar = (v) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Créditos do Simples agrupados por alíquota, com a frase de dados adicionais do desktop (uma por alíquota).
 * @param {object[]} itens resultados de item.calcularItem
 */
function creditosSimples(itens) {
	const porAliquota = new Map();
	for (const it of itens) {
		const c = it.icms && it.icms.creditoSimples;
		if (!c || !(c.valor > 0)) continue;
		const chave = num(c.aliquota);
		porAliquota.set(chave, num(porAliquota.get(chave)) + c.valor);
	}
	return [...porAliquota.entries()].sort((a, b) => a[0] - b[0]).map(([aliquota, valor]) => ({
		aliquota,
		valor: arred(valor),
		texto: `PERMITE O CRÉDITO DE ICMS NO VALOR DE R$ ${formatar(valor)} COM A ALÍQUOTA DE ${formatar(aliquota)} %`,
	}));
}

/**
 * @param {object[]} itens resultados de item.calcularItem
 * @param {object} [opcoes]
 * @param {boolean} [opcoes.reterDesoneracao] subtrair o ICMS desonerado do total (padrão true)
 */
function calcularTotais(itens, { reterDesoneracao = true } = {}) {
	const lista = itens || [];
	const soma = (fn) => somar(lista.map(fn));
	const t = {
		produtos: soma((i) => i.valorProdutos),
		desconto: soma((i) => i.desconto),
		frete: soma((i) => i.frete),
		seguro: soma((i) => i.seguro),
		outras: soma((i) => i.outras),
		baseIcms: soma((i) => i.icms.base),
		icms: soma((i) => i.icms.valor),
		icmsDiferido: soma((i) => i.icms.valorDiferido),
		icmsDesonerado: soma((i) => i.icms.desoneracao.valor),
		icmsRecolhido: soma((i) => i.icms.recolhimento.valor),
		baseIcmsSt: soma((i) => i.icmsSt.base),
		icmsSt: soma((i) => i.icmsSt.valor),
		baseFcp: soma((i) => i.fcp.base),
		fcp: soma((i) => i.fcp.valor),
		baseFcpSt: soma((i) => i.fcpSt.base),
		fcpSt: soma((i) => i.fcpSt.valor),
		fcpStSomadoTotal: soma((i) => (i.fcpSt.somarTotalNota ? i.fcpSt.valor : 0)),
		baseDifal: soma((i) => i.difal.base),
		difal: soma((i) => i.difal.valor),
		difalRemetente: soma((i) => i.difal.valorRemetente),
		fcpDestino: soma((i) => i.difal.fcp.valor),
		baseII: soma((i) => i.ii.base),
		ii: soma((i) => i.ii.valor),
		baseIpi: soma((i) => i.ipi.base),
		ipi: soma((i) => i.ipi.valor),
		ipiDevolvido: soma((i) => i.ipi.valorDevolvido),
		basePis: soma((i) => i.pis.base),
		pis: soma((i) => i.pis.valor),
		baseCofins: soma((i) => i.cofins.base),
		cofins: soma((i) => i.cofins.valor),
		pisSomadoTotal: soma((i) => (i.pis.somarTotalNota ? i.pis.valor : 0)),
		cofinsSomadoTotal: soma((i) => (i.cofins.somarTotalNota ? i.cofins.valor : 0)),
		monofasicoQuantidade: arred(lista.reduce((s, i) => s + num(i.monofasico.quantidadeBase), 0), 4),
		monofasico: soma((i) => i.monofasico.valor),
		creditoSimples: soma((i) => i.icms.creditoSimples.valor),
	};
	t.pisRetido = soma((i) => (i.pisCofins && i.pisCofins.reterValor ? i.pis.valor : 0));
	t.cofinsRetido = soma((i) => (i.pisCofins && i.pisCofins.reterValor ? i.cofins.valor : 0));
	t.ibscbs = ibsCbsCalc.totalizar(lista.map((i) => i.ibscbs));
	t.creditosSimples = creditosSimples(lista);
	const imp = (i) => i.importacao || {};
	t.importacao = {
		aduaneiras: soma((i) => imp(i).aduaneiras),
		iof: soma((i) => imp(i).iof),
		siscomex: soma((i) => imp(i).siscomex),
		afrmm: soma((i) => imp(i).afrmm),
		naBaseIcms: soma((i) => imp(i).naBaseIcms),
		totalIgualBaseIcms: lista.some((i) => imp(i).totalIgualBaseIcms),
	};
	// Itens com "total = base do ICMS": troca o total calculado do item pela base
	const ajusteImportacao = soma((i) => (imp(i).totalIgualBaseIcms ? num(i.total) - num(imp(i).totalCalculado) : 0));
	t.totalNota = arred(t.produtos - t.desconto + t.frete + t.seguro + t.outras + t.ipi + t.ipiDevolvido + t.icmsSt
		+ t.fcpStSomadoTotal + t.icmsRecolhido - (reterDesoneracao ? t.icmsDesonerado : 0) + t.pisSomadoTotal + t.cofinsSomadoTotal
		+ ajusteImportacao);
	return t;
}

/**
 * Total da nota com produtos e serviços (levantamento 04_servicos_ibscbs.md, seção 4 — uma fórmula só, por componentes).
 * Pura.
 *   mercadorias + acréscimos − desoneração = `totais.totalNota` dos produtos (calcularTotais)
 *   serviços    = Σ (total − desconto) dos serviços considerados
 *   retenções   = PIS/COFINS retidos dos produtos + retenções dos serviços que saem do total (servico.js: ISS, INSS,
 *                 IRRF, CSLL conforme as caixas — decisão 8 — e PIS/COFINS retidos)
 *   total       = produtos + serviços − retenções
 * IBS/CBS não entram (informativos em 2026); `ibscbs` traz a soma de produtos e serviços.
 * Diferenças do desktop: uma fórmula para tudo (D14, D17), desoneração subtraída uma vez (D15), retenções calculadas
 * junto com o total, sem estado entre chamadas (D16).
 * @param {object} p
 * @param {object} [p.produtos] totais de calcularTotais
 * @param {object} [p.servicos] totais de servico.calcularTotaisServicos
 */
function calcularTotalNota({ produtos = null, servicos = null } = {}) {
	const p = produtos || {};
	const s = servicos || {};
	const r = s.retencoes || {};
	const retencoes = {
		pisProdutos: num(p.pisRetido),
		cofinsProdutos: num(p.cofinsRetido),
		iss: r.subtraido ? num(r.subtraido.iss) : 0,
		inss: r.subtraido ? num(r.subtraido.inss) : 0,
		irrf: r.subtraido ? num(r.subtraido.irrf) : 0,
		csll: r.subtraido ? num(r.subtraido.csll) : 0,
		pisServicos: r.subtraido ? num(r.subtraido.pis) : 0,
		cofinsServicos: r.subtraido ? num(r.subtraido.cofins) : 0,
	};
	retencoes.total = somar(Object.values(retencoes));
	const totalProdutos = num(p.totalNota);
	const totalServicos = num(s.liquido);
	return {
		produtos: totalProdutos,
		servicos: totalServicos,
		retencoes,
		ibscbs: ibsCbsCalc.somarTotais(p.ibscbs || ibsCbsCalc.totalizar([]), s.ibscbs || ibsCbsCalc.totalizar([])),
		total: arred(totalProdutos + totalServicos - retencoes.total),
	};
}

module.exports = { calcularTotais, calcularTotalNota, creditosSimples };
