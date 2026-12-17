const { num, arred } = require('../numero');
const { valorNaBase } = require('./desconto');

/*
 * ICMS próprio do item de produto — como a gravação (UTributos.pas:1008-1136; levantamento 03_tributos_nfe.md,
 * seção 5), com desoneração, ICMS recolhido e monofásico como a tela (02_produtos_tela.md, seções 5.3, 5.7 e 5.8).
 * Funções puras.
 *
 * Base: (V + frete + seguro + outras + IPI + impostos da importação) × incidência ÷ 100, arredondada; incidência 0 =
 * base 0 (não é 100 %). Valor: ICMS da operação × (100 − diferimento) ÷ 100; o diferido é a diferença.
 *
 * Diferenças do desktop:
 * - CST 51 (defeito 10): a base é calculada UMA vez, com o IPI fora da redução, e o valor, o diferido, o recolhido e
 *   os totais saem dessa mesma base (o desktop calculava o valor com a base antiga e acumulava os totais antes de
 *   refazer a base).
 * - Item que fica sem ICMS tem a base zerada também no total (defeito 11; o desktop zerava a base do item e somava a
 *   base no total quando o diferimento era ≥ 95 %, causando a rejeição 531). No CST 51 a base fica, como no desktop.
 * - Cálculo "por dentro" da importação arredondado em 2 casas (defeito 12).
 * - Recolhido por item (D-13; o desktop guardava o acumulado da nota no item).
 * - Monofásico (decisão 14, D-14): alíquota ad rem em R$ por unidade, sem dividir por 100; base = quantidade ×
 *   fator da unidade tributável, recalculada sempre (4 casas, como o leiaute).
 * - Desoneração só no item que a tem (decisão 7, D-09 a D-12): ver `desonerar`.
 * - Crédito do Simples (CSOSN 101/201) por item; a frase dos dados adicionais é montada nos totais, por alíquota
 *   (defeito 21).
 */

/** Tratamento (CST de 2 dígitos ou CSOSN de 3) a partir da regra. */
const tratamentoDe = (regra) => String((regra && regra.tratamento) || '').trim();

/** CSTs em que a NF-e pede a redução da base (pRedBC). */
const CST_COM_REDUCAO = ['20', '70', '51', '90'];

/**
 * PIS e COFINS da "primeira passada" (só entram na base do ICMS da importação, UTributos.pas:1010-1019).
 * @returns {{ pis: number, cofins: number }}
 */
function pisCofinsImportacao({ valor, desconto, frete, seguro, outras, regraCofins }) {
	const r = regraCofins || {};
	const despesas = r.freteNaBase ? num(frete) + num(seguro) + num(outras) : 0;
	const base = num(valor) - num(desconto) + despesas;
	return { pis: arred((base * num(r.aliquotaPis)) / 100), cofins: arred((base * num(r.aliquotaCofins)) / 100) };
}

/**
 * ICMS próprio, diferimento e recolhido do item.
 * @param {object} p
 * @param {object} p.ctx cabeçalho (empresa.tipoDescontoTributos, importacao)
 * @param {number} p.valor vProd; @param {number} p.desconto; @param {number} p.frete; @param {number} p.seguro;
 * @param {number} p.outras despesas rateadas
 * @param {number} p.ipiBase IPI que entra na base (ipi.ipiNaBaseIcms)
 * @param {object} p.regraIcms resultado de regras/icms.buscar
 * @param {object} [p.impostosImportacao] `{ pis, cofins, ii }` para os SOMA_*_BASE_ICMS da importação
 * @param {boolean} [p.somarOutrasDespesasBaseIcms] cad_nf.SOMAR_OUTRAS_DESPESAS_BASE_ICMS
 * @param {number} [p.despesasImportacao] aduaneiras/IOF/Siscomex/AFRMM que entram na base (importacao.despesasNaBaseIcms;
 *   0 = fora da base, como hoje — questão fiscal 13); só na importação, antes do cálculo "por dentro"
 * @param {number} [p.ibsCbsNaBase] IBS (estadual + municipal) e CBS do item que entram na base (notas a partir de
 *   01/01/2027 com o parâmetro ibscbs_base_icms_ufs; ver item.js). Entra como as demais parcelas, antes da incidência
 */
function calcularICMS({ ctx, valor, desconto, frete = 0, seguro = 0, outras = 0, ipiBase = 0, regraIcms, impostosImportacao = null, somarOutrasDespesasBaseIcms = false, despesasImportacao = 0, ibsCbsNaBase = 0 }) {
	const r = regraIcms || {};
	const tratamento = tratamentoDe(r);
	const aliquota = num(r.aliquota);
	const incidencia = num(r.incidencia);
	const diferimento = num(r.diferimento);
	const recolhimento = num(r.recolhimento);

	let impostos = 0;
	if (ctx.importacao && impostosImportacao) {
		if (r.somarPisBaseIcms) impostos += num(impostosImportacao.pis);
		if (r.somarCofinsBaseIcms) impostos += num(impostosImportacao.cofins);
		if (r.somarIiBaseIcms) impostos += num(impostosImportacao.ii);
	}
	const freteIcms = r.somarFreteBaseIcms ? num(frete) : 0;
	const outrasIcms = somarOutrasDespesasBaseIcms ? num(outras) : 0;
	const vIcms = valorNaBase('ICMS', {
		valor, desconto, tipoDesconto: ctx.empresa && ctx.empresa.tipoDescontoTributos, subtrairDescontoIcms: !!r.subtrairDescontoBaseIcms,
	});
	const ibsCbs = arred(ibsCbsNaBase);
	const semIpi = vIcms + freteIcms + num(seguro) + outrasIcms + impostos + (ctx.importacao ? num(despesasImportacao) : 0) + ibsCbs;

	const porDentro = !!(ctx.importacao && r.importacaoBaseIcms);
	let base;
	if (tratamento === '51' && !porDentro) base = arred((semIpi * incidencia) / 100) + (incidencia > 0 ? num(ipiBase) : 0);
	else base = arred(((semIpi + num(ipiBase)) * incidencia) / 100);
	if (porDentro && aliquota < 100) base = arred(base / ((100 - aliquota) / 100));
	base = arred(base);

	const valorOperacao = arred((base * aliquota) / 100);
	const valorIcms = arred((valorOperacao * (100 - diferimento)) / 100);
	const valorDiferido = arred(valorOperacao - valorIcms);
	const valorRecolhido = arred((base * recolhimento) / 100);
	const baseCalculada = base;
	// Sem ICMS, sem base (no CST 51 a base fica, como o desktop: diferimento total mostra a base)
	if (!(valorIcms > 0) && tratamento !== '51') base = 0;

	return {
		regraId: num(r.regraId),
		origem: String(r.origem || ''),
		tratamento,
		cst: String(r.cst || ''),
		base,
		baseCalculada,
		incidencia,
		reducao: CST_COM_REDUCAO.includes(tratamento) && incidencia > 0 && incidencia < 100 ? arred(100 - incidencia, 4) : 0,
		aliquota,
		valorOperacao,
		diferimento,
		valorDiferido,
		valor: valorIcms,
		recolhimento: { aliquota: recolhimento, valor: valorRecolhido },
		desoneracao: { valor: 0, motivo: null },
		creditoSimples: { aliquota: 0, valor: 0 },
		...(ibsCbs > 0 ? { ibsCbsNaBase: ibsCbs } : {}),
	};
}

/** CSTs que podem ter ICMS desonerado (leiaute da NF-e). */
const CST_DESONERACAO = ['20', '30', '40', '41', '50', '51', '70', '90'];

/**
 * Desoneração do item (decisão 7). Só o item com USAR_DESONERACAO na regra e CST que admite desoneração.
 * - CST 51/90 (e os demais com diferimento): valor desonerado = ICMS diferido do item, sobre a mesma base.
 * - CST 40/41/50 (sem ICMS destacado): o valor vem do rateio do valor informado no cabeçalho (`informado`); sem ele, o
 *   ICMS que seria devido com a alíquota da regra (base calculada × alíquota). A base e o valor do ICMS do item ficam 0.
 * - O item desonerado não tem DIFAL (o chamador confere `icms.desoneracao.valor > 0`).
 * Diferença do desktop: o desktop zerava a base de ICMS e o DIFAL da NOTA inteira (D-09), somava o diferido da base
 * anterior (D-10), não voltava o total a zero (D-11) e o XML zerava o vICMS de todos os itens (defeito 20).
 * @param {object} icms resultado de calcularICMS (alterado e devolvido)
 * @param {object} regraIcms
 * @param {number|null} [informado] parte do valor desonerado informado no cabeçalho que cabe a este item
 */
function desonerar(icms, regraIcms, informado = null) {
	if (!regraIcms || !regraIcms.usarDesoneracao || !CST_DESONERACAO.includes(icms.tratamento)) return icms;
	let valor;
	if (['40', '41', '50'].includes(icms.tratamento)) {
		valor = informado !== null && informado !== undefined ? arred(informado) : arred((icms.baseCalculada * icms.aliquota) / 100);
		icms.base = 0;
		icms.valor = 0;
		icms.valorOperacao = 0;
		icms.valorDiferido = 0;
	} else {
		valor = icms.valorDiferido;
	}
	icms.desoneracao = { valor: valor > 0 ? valor : 0, motivo: null };
	return icms;
}

/**
 * Crédito do Simples Nacional (CSOSN 101/201, UTributos.pas:1127-1136 e 1469-1477): a alíquota e o valor calculados
 * viram o crédito (pCredSN/vCredICMSSN) e o ICMS do item fica sem base e sem valor.
 * @param {object} icms resultado de calcularICMS (alterado e devolvido)
 */
function creditoSimples(icms) {
	if (!['101', '201'].includes(icms.tratamento)) return icms;
	icms.creditoSimples = { aliquota: icms.aliquota, valor: icms.valor };
	icms.base = 0;
	icms.valor = 0;
	return icms;
}

/**
 * ICMS monofásico (CST 61, decisão 14): qBCMonoRet = quantidade × fator da unidade tributável; adRemICMSRet = alíquota
 * da regra em R$ por unidade; vICMSMonoRet = qBCMonoRet × adRem.
 * @param {object} p `{ quantidade, fatorTributavel, regraIcms }`
 */
function monofasico({ quantidade, fatorTributavel = 1, regraIcms }) {
	const m = (regraIcms && regraIcms.monofasico) || {};
	if (!m.aplica) return { quantidadeBase: 0, aliquotaAdRem: 0, valor: 0 };
	const fator = num(fatorTributavel) || 1;
	const qtd = num(quantidade) * fator;
	const adRem = num(m.aliquota);
	return { quantidadeBase: arred(qtd, 4), aliquotaAdRem: adRem, valor: arred(qtd * adRem) };
}

module.exports = { calcularICMS, pisCofinsImportacao, desonerar, creditoSimples, monofasico, CST_DESONERACAO };
