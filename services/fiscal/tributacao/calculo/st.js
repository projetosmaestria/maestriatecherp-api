const { num, arred } = require('../numero');
const { valorNaBase } = require('./desconto');

/*
 * ICMS a subtrair (presumido) e ICMS-ST do item — como a gravação (UTributos.pas:1138-1375; levantamento
 * 03_tributos_nfe.md, seções 6 e 7). Funções puras.
 *
 * ST só com alíquota de ST > 0 e tratamento diferente de 60 (CST) e 500 (CSOSN).
 * MVA: base = (V − D + frete + seguro + outras + IPI) com a margem, × incidência da ST; pauta: pauta × quantidade +
 * despesas + IPI. Aplicação da MVA 'B' = a base é só a margem.
 * CTM (`regra.ctm = 'C'`): valor = base × percentual do CNAE (regras_ativ.CTM) e base da ST = (ICMS + CTM) ÷ alíquota.
 *
 * Decisão 1: o ICMS próprio (ou o presumido) é subtraído UMA vez, aqui; o valor devolvido é o líquido que vai ao XML
 * (vICMSST) e ao total da nota.
 *   dedução = ICMS a subtrair      se INCID_SUBTR > 0 e ALIQ_SUBTR > 0
 *           = ICMS próprio do item nos demais casos (sem incidência de subtração ou sem ALIQ_SUBTR)
 *   Ponto 1 do fiscal (aprovado em 11/11/2026): regra de ST sem alíquota de subtração (ALIQ_SUBTR 0/vazio) deduz o
 *   ICMS próprio do item (regra legal: a ST é o imposto da operação seguinte menos o da própria operação).
 *   única: vST = max(0, base × alíq. ST − dedução); base dupla: a fórmula já deduz o interestadual, sem nova dedução.
 *
 * Diferenças do desktop (defeitos do levantamento 03, seção 13):
 *  1. Dedução uma vez só (o desktop deduzia na gravação e de novo no XML).
 *  2. DUPLA_4 com a fórmula própria: base B, valor B × (aE − aI) (o desktop usava as funções da DUPLA_1).
 *  3. FCP na base dupla pelo mesmo `fc` (SOMAR_FCP_BASE_CALCULO_ICMSST) na base e no valor, em todas as duplas.
 *  5. Pauta: margem (VALOR_MVA) zero — o desktop herdava a margem do item anterior.
 *  6. SOMAR_TOTAL_IPI_BASE_ICMSST respeitado em todos os ramos (o desktop somava o IPI na pauta e com incidência 0).
 *  7. Incidência da ST 0 = 100 % (sem redução), aqui e no pRedBCST (o XML mandava 100 % de redução).
 *  8. ST nunca negativa.
 *  9. CTM: a base da ST usa o ICMS próprio do item (o desktop usava a última variável, às vezes o ICMS recolhido).
 * 12. Bases arredondadas em 2 casas.
 * 13. Base do ICMS a subtrair gravada já reduzida (INCID_SUBTR) e arredondada nos dois ramos.
 * 15. O IPI somado é o IPI efetivo do item (ipi.calcularIPI), e não um segundo cálculo.
 * 16. Sem ALIQ_SUBTR a ST deduz o ICMS próprio (o desktop não deduzia nada e a ST saía cheia — caso C).
 * Mantido como o desktop (confirmar com o fiscal): a pauta não aplica a incidência da ST; no CTM com aplicação 'A' a
 * margem não entra; as bases duplas deduzem "base com MVA × alíquota do ICMS" (defeito 4).
 */

const TEM_ST_EXCLUIDA = ['60', '500'];

/** Fração (0,18) a partir do percentual (18). */
const fr = (p) => num(p) / 100;

/**
 * Base dupla da ST (uFuncoesRegrasImpostos.pas:1532-1644, com os defeitos 2 e 3 corrigidos).
 * @param {string} tipo 'DUPLA_1' | 'DUPLA_2' | 'DUPLA_3' | 'DUPLA_4'
 * @param {number} B base da ST (com MVA); @param {number} aliqSt; @param {number} aliqIcms; @param {number} fcp alíquota
 *   do FCP somada no divisor (0 sem SOMAR_FCP_BASE_CALCULO_ICMSST)
 * @returns {{ base: number, valor: number }} sem arredondar
 */
function baseDupla(tipo, B, aliqSt, aliqIcms, fcp = 0) {
	const aE = fr(aliqSt);
	const aI = fr(aliqIcms);
	const fc = fr(fcp);
	const divisor = 1 - (aE + fc);
	switch (tipo) {
		case 'DUPLA_1': {
			const base = divisor > 0 ? (B - B * aI) / divisor : 0;
			return { base, valor: base * aE - B * aI };
		}
		case 'DUPLA_2': {
			const base = divisor > 0 ? (B - B * aI) / divisor : 0;
			return { base, valor: base * (aE - aI) };
		}
		case 'DUPLA_3': {
			const base = divisor > 0 ? B / divisor : 0;
			return { base, valor: base * (aE - aI) };
		}
		case 'DUPLA_4':
			return { base: B, valor: B * (aE - aI) };
		default:
			return { base: B, valor: B * aE };
	}
}

/**
 * ICMS a subtrair / presumido (UTributos.pas:1138-1184). Só com INCID_SUBTR > 0.
 * `ibsCbsNaBase`: IBS e CBS do item que entram na base do ICMS a partir de 01/01/2027 (ver item.js); somados ao líquido,
 * como o frete.
 * @returns {{ base: number, aliquota: number, incidencia: number, valor: number }}
 */
function calcularSubtracao({ valor, desconto, frete = 0, seguro = 0, outrasIcms = 0, valorIpi = 0, regraIcms, ibsCbsNaBase = 0 }) {
	const r = regraIcms || {};
	const aliquota = num(r.aliquotaSubtracao);
	const incidencia = num(r.incidenciaSubtracao);
	const res = { base: 0, aliquota, incidencia, valor: 0 };
	if (!(incidencia > 0)) return res;
	const ipi = r.somarIpiBaseIcmsPresumido ? num(valorIpi) : 0;
	const liquido = valorNaBase('ST', { valor, desconto }) + num(frete) + num(seguro) + num(outrasIcms) + arred(ibsCbsNaBase);
	// MVA: IPI dentro da redução; CTM: IPI depois da redução (como o desktop)
	const base = r.ctm === 'C' ? arred((liquido * incidencia) / 100) + ipi : arred(((liquido + ipi) * incidencia) / 100);
	res.valor = arred((base * aliquota) / 100);
	res.base = res.valor > 0 ? arred(base) : 0;
	return res;
}

/**
 * ICMS-ST do item.
 * @param {object} p
 * @param {number} p.valor vProd; @param {number} p.desconto; @param {number} p.quantidade quantidade tributável (pauta)
 * @param {number} p.frete @param {number} p.seguro @param {number} p.outrasIcms outras despesas que entram no ICMS
 * @param {number} p.valorIpi IPI efetivo do item
 * @param {object} p.icms resultado de icms.calcularICMS (valor próprio e alíquota)
 * @param {object} p.subtracao resultado de calcularSubtracao
 * @param {object} p.regraIcms resultado de regras/icms.buscar
 * @param {number} [p.aliquotaFcp] alíquota da regra de FCP do item (base dupla com FCP)
 * @param {number} [p.ctmPercentual] percentual do CTM do CNAE (regras_ativ.CTM), só com regra.ctm = 'C'
 * @param {number} [p.ibsCbsNaBase] IBS e CBS do item na base (a partir de 01/01/2027; ver item.js): somados às despesas
 *   antes da MVA e da incidência. A pauta não recebe (o valor da pauta é fixado pela UF)
 * @returns {{ base, aliquota, margem, incidencia, reducao, pauta, valorMva, modalidade, baseDupla, valor, deducao }}
 */
function calcularST({ valor, desconto, quantidade, frete = 0, seguro = 0, outrasIcms = 0, valorIpi = 0, icms, subtracao, regraIcms, aliquotaFcp = 0, ctmPercentual = 0, ibsCbsNaBase = 0 }) {
	const r = regraIcms || {};
	const aliquota = num(r.aliquotaSt);
	const margem = num(r.margemSt);
	const incidenciaInformada = num(r.incidenciaSt);
	const incidencia = incidenciaInformada > 0 ? incidenciaInformada : 100;
	const pauta = num(r.pautaSt);
	const tipoBase = r.baseCalculoSt || 'UNICA';
	const res = {
		base: 0, aliquota, margem, incidencia, reducao: 0, pauta, valorMva: 0, modalidade: null,
		baseDupla: tipoBase, valor: 0, deducao: 0, ctm: r.ctm === 'C' ? num(ctmPercentual) : 0,
	};
	if (!(aliquota > 0) || TEM_ST_EXCLUIDA.includes(String((icms && icms.tratamento) || r.tratamento || ''))) return res;

	const ipi = r.somarIpiBaseSt ? num(valorIpi) : 0;
	const despesas = num(frete) + num(seguro) + num(outrasIcms);
	// IBS/CBS na base (2027): fora da pauta, junto das despesas nos demais ramos
	const ibsCbs = pauta > 0 ? 0 : arred(ibsCbsNaBase);
	const liquido = valorNaBase('ST', { valor, desconto }) + ibsCbs;
	const aI = num(icms && icms.aliquota);
	const fcpBase = r.somarFcpBaseSt ? num(aliquotaFcp) : 0;

	let base;
	let va = 0;
	let bruto;
	if (r.ctm === 'C') {
		// CTM (UTributos.pas:1282-1370)
		if (pauta > 0) base = pauta * num(quantidade) + despesas + ipi;
		else if (incidenciaInformada > 0) base = arred(((liquido + despesas) * incidencia) / 100) + ipi;
		else base = liquido + despesas + ipi;
		va = (base * margem) / 100;
		if (r.aplicacaoMva === 'B') base = va;
		const valorCtm = arred((base * num(ctmPercentual)) / 100);
		bruto = valorCtm;
		base = aliquota > 0 ? ((num(icms && icms.valor) + valorCtm) / aliquota) * 100 : 0;
		res.deducao = 0;
	} else {
		if (pauta > 0) {
			base = pauta * num(quantidade) + despesas + ipi;
			va = 0;
		} else {
			const b0 = liquido + despesas + ipi;
			va = (b0 * margem) / 100;
			base = ((b0 + va) * incidencia) / 100;
		}
		if (r.aplicacaoMva === 'B') base = va;
		const aliqSubtr = num(r.aliquotaSubtracao);
		let deducao = 0;
		if (aliqSubtr > 0 && num(r.incidenciaSubtracao) > 0) deducao = num(subtracao && subtracao.valor);
		else deducao = num(icms && icms.valor); // inclusive sem ALIQ_SUBTR (ponto 1 do fiscal; diferença 16)
		res.deducao = deducao;
		bruto = arred((arred(base) * aliquota) / 100) - deducao;
	}

	if (tipoBase !== 'UNICA') {
		const d = baseDupla(tipoBase, arred(base), aliquota, aI, fcpBase);
		base = d.base;
		bruto = d.valor;
		res.deducao = 0;
	}

	res.valorMva = arred(va);
	res.valor = arred(bruto > 0 ? bruto : 0);
	res.base = res.valor > 0 ? arred(base) : 0;
	res.reducao = incidenciaInformada > 0 && incidenciaInformada < 100 ? arred(100 - incidenciaInformada, 4) : 0;
	// modBCST do XML: 5 pauta, 0 preço tabelado (MVA zero com aplicação 'A'), 4 margem
	res.modalidade = pauta > 0 ? 5 : (r.aplicacaoMva !== 'B' && !(margem > 0) ? 0 : 4);
	return res;
}

module.exports = { calcularST, calcularSubtracao, baseDupla };
