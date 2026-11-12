const { D, roundDec, currency } = require('../dinheiro');

/*
 * Cálculo de IPI, ICMS, ICMS-ST, DIFAL, PIS, COFINS e FCP de UM item. Funções puras (sem banco): recebem o item, as regras já
 * resolvidas e o contexto, e devolvem Decimals.
 *
 * Conversão de TItemImpostosPedido.calcular (sax/_Shared/objetos/uImpostosPedido.pas:392-1194), com o algoritmo descrito passo a passo
 * em docs/plano_calculo_impostos_anexo_d.md (D.2 a D.6). PARIDADE com o serviço /sax/imposto: o comportamento do Delphi é reproduzido
 * inclusive onde parece defeito (decisão de 09/11/2026: corrigir depois, no SAX, e replicar). Os pontos estão marcados "PARIDADE".
 * Ver também D.8 (armadilhas).
 *
 * Campos Currency do Delphi (4 casas fixas) passam por currency(); contas intermediárias ficam em precisão cheia.
 */

const ZERO = D(0);
const CEM = D(100);

/**
 * @param {object} item
 * @param {Decimal} item.bruto        quantidade × valor unitário
 * @param {Decimal} item.desconto, item.frete, item.seguro, item.outrasDespesas
 * @param {Decimal} item.quantidade
 * @param {Decimal} item.fatorQuantidade
 * @param {boolean} item.lei400IPI
 * @param {Decimal} item.incidenciaLei400IPI
 * @param {object} regras  { ipi, icms, cofins, fcp }  saídas dos resolvedores (services/impostos/regras/*)
 * @param {object} ctx
 * @param {{regimeTributario:string, tipoDescontoTributos:string}} ctx.empresa
 * @param {{consumidorFinal:boolean}} ctx.destinatario
 * @param {Decimal} [ctx.ctmCliente]            regras_ativ.ctm do CNAE principal do cliente (ST variante CTM)
 * @param {Decimal} [ctx.stUnitUltimaEntrada]   VALOR_SUBST ÷ QUANTIDADE da última entrada do produto (subtração de ST na base de PIS/COFINS)
 * @returns {object} valores do item (Decimal)
 */
function calcularItemImposto(item, regras, ctx) {
	const { ipi, icms, cofins, fcp } = regras;
	const emp = ctx.empresa;
	const bruto = D(item.bruto); const desc = D(item.desconto); const frete = D(item.frete); const seguro = D(item.seguro); const outras = D(item.outrasDespesas);
	const qf = D(item.quantidade).times(D(item.fatorQuantidade)); // QF = quantidade × fator
	const tipoDescE = emp.tipoDescontoTributos === 'E';
	const tipoDescI = emp.tipoDescontoTributos === 'I';
	const freteDespesas = frete.plus(seguro).plus(outras);
	const rd = roundDec;

	// ---------------------------------------------------------------- IPI (D.2)
	// valorIPI/baseIPI representam as propriedades do objeto (ValorIPI/BaseIPI). PARIDADE: o bloco de ST pode sobrescrever valorIPI (D.8, item 1).
	let baseIPI = ZERO; let valorIPI = ZERO;
	if (ipi.cstIPI !== '') {
		const aliqIPI = D(ipi.aliqValIPI);
		if (ipi.tipoTributIPI === 'A') {
			const fr = ipi.freteBaseIPI === 'S' ? freteDespesas : ZERO;
			if (tipoDescI) {
				baseIPI = item.lei400IPI
					? rd(fr.plus(bruto.minus(desc)).times(D(item.incidenciaLei400IPI)).div(CEM), 2)
					: rd(fr.plus(bruto.minus(desc)), 2);
			} else {
				baseIPI = item.lei400IPI
					? rd(fr.plus(bruto).times(D(item.incidenciaLei400IPI)).div(CEM), 2)
					: rd(fr.plus(bruto), 2);
			}
			if (ipi.subtrairDescontoBaseIPI && tipoDescE) baseIPI = baseIPI.minus(desc);
			valorIPI = rd(baseIPI.times(aliqIPI.div(CEM)), 2);
		} else {
			// PARIDADE (D.8, item 2): com Lei 400 o Delphi soma (quantidade + fator) onde o caso comum multiplica
			baseIPI = item.lei400IPI
				? rd(D(item.quantidade).plus(D(item.fatorQuantidade)).times(D(item.incidenciaLei400IPI)).div(CEM), 2)
				: rd(qf, 2);
			if (ipi.subtrairDescontoBaseIPI && tipoDescE) baseIPI = baseIPI.minus(desc);
			valorIPI = rd(baseIPI.times(aliqIPI), 2);
		}
	}
	if (valorIPI.lte(0)) baseIPI = ZERO;

	// ---------------------------------------------------------------- ICMS (D.3)
	const aliqICMS = D(icms.aliqICMS);
	const ipiIcms = (emp.regimeTributario === 'N' && ctx.destinatario.consumidorFinal && !item.lei400IPI) ? valorIPI : ZERO;
	const base0 = rd(bruto.minus(desc).plus(freteDespesas).times(D(icms.incidICMS)).div(CEM), 2).plus(ipiIcms);
	let baseICMSAux = base0;
	const icmsAux = rd(baseICMSAux.times(aliqICMS.div(CEM)), 2);
	let icmsTemp = rd(icmsAux.times(CEM.minus(D(icms.diferICMS)).div(CEM)), 2);
	let baseICMS = baseICMSAux;
	if (icmsTemp.lte(0)) baseICMSAux = ZERO;
	baseICMS = (baseICMSAux.isZero() && D(icms.diferICMS).gte(95)) ? baseICMS : baseICMSAux;
	const valorICMS = icmsTemp;
	const fBaseICMSx = baseICMSAux;   // guardados para o ST e para PIS/COFINS
	const fValorICMSx = icmsTemp;

	// DIFAL: sem arredondar; base_difal nunca é preenchida (D.8, item 5)
	const valorDIFAL = icms.calcularAliquotaDIFAL
		? baseICMS.times(D(icms.incidenciaDIFAL).div(CEM)).times(D(icms.aliquotaDIFAL).div(CEM)).minus(baseICMS.times(aliqICMS.div(CEM)))
		: ZERO;

	const baseRecolh = rd(bruto.minus(desc).plus(freteDespesas).times(D(icms.incidICMS)).div(CEM), 2).plus(valorIPI);
	const valorRecolhimento = rd(baseRecolh.times(D(icms.recICMS).div(CEM)), 2);

	// ---------------------------------------------------------------- ICMS-ST (D.4)
	const cst = String(icms.cst || '');
	const cst2a4 = cst.substr(1, 3);
	const cst2a3 = cst.substr(1, 2);
	const aliqSubst = D(icms.aliqSubst);
	let valorST = ZERO; let valorICMSST = ZERO; let baseICMSST = ZERO;
	const somarIPIBase = !!icms.somarTotalIpiBaseIcmsSt;
	const somarIPIBasePresumido = !!icms.somarIpiBaseIcmsPresumido;
	const aliqIPI = D(ipi.aliqValIPI);
	let icmsTemporario = icmsTemp; // PARIDADE: o ramo CTM reaproveita e pode sobrescrever ICMSTemporario

	const ipiParaST = () => {
		if (ipi.tipoTributIPI === 'A') {
			const fr = ipi.freteBaseIPI === 'S' ? freteDespesas : ZERO;
			return tipoDescI ? rd(fr.plus(bruto.minus(desc)).times(aliqIPI.div(CEM)), 2) : rd(fr.plus(bruto).times(aliqIPI.div(CEM)), 2);
		}
		return rd(qf.times(aliqIPI), 2);
	};
	const ctmRegra = icms.ctm || '';

	if (aliqSubst.gt(0) && cst2a4 !== '60' && cst2a4 !== '500' && (ctmRegra === 'M' || ctmRegra === '')) {
		// ---- MVA
		valorIPI = ipiParaST();                                         // PARIDADE: atribui a PROPRIEDADE ValorIPI (D.8, item 1)
		const ipiPresumido = somarIPIBasePresumido ? valorIPI : ZERO;
		if (!somarIPIBase) valorIPI = ZERO;                              // PARIDADE: zera o valor de IPI do item

		let baseTemp; let VA = ZERO;
		if (D(icms.pautaSubst).gt(0)) {
			baseTemp = D(icms.pautaSubst).times(qf).plus(freteDespesas).plus(valorIPI);
		} else if (D(icms.incidSubst).gt(0)) {
			const t = bruto.minus(desc).plus(freteDespesas).plus(valorIPI);
			VA = t.times(D(icms.margemSubst).div(CEM));
			baseTemp = t.plus(VA).times(D(icms.incidSubst).div(CEM));
		} else {
			const t = bruto.minus(desc).plus(freteDespesas).plus(valorIPI);
			VA = t.times(D(icms.margemSubst).div(CEM));
			baseTemp = t.plus(VA);
		}

		let icmsSubtrairAux = ZERO;
		if (D(icms.incidSubtr).gt(0)) {
			if (!somarIPIBase) valorIPI = ZERO;
			const baseSubtr = bruto.minus(desc).plus(freteDespesas).plus(ipiPresumido); // (a primeira atribuição de BASE_SUBTR no Delphi é sobrescrita)
			icmsSubtrairAux = baseSubtr.times(D(icms.incidSubtr).div(CEM)).times(D(icms.aliqSubtr).div(CEM));
		}

		baseTemp = icms.aplicMVA === 'A' ? baseTemp : VA;               // com pauta, VA não é atribuído no Delphi (lixo de pilha); aqui 0
		const bruta = rd(baseTemp.times(aliqSubst.div(CEM)), 2);
		if (D(icms.aliqSubtr).gt(0) && !aliqICMS.eq(D(icms.aliqSubtr))) valorST = currency(bruta.minus(icmsSubtrairAux));
		else valorST = currency(bruta.minus(fValorICMSx));
		if (valorST.lte(0)) valorST = currency(bruta.minus(icmsSubtrairAux));
		if (valorST.lte(0)) baseTemp = ZERO;

		valorICMSST = valorST; baseICMSST = baseTemp;
	} else if (aliqSubst.gt(0) && cst2a3 !== '60' && cst2a4 !== '500' && ctmRegra === 'C') {
		// ---- CTM (percentual do CNAE principal do cliente)
		const ctmApi = ipiParaST();
		if (D(icms.incidSubtr).gt(0)) {
			const ipiPresumido = somarIPIBasePresumido ? ipiIcms : ZERO;
			let baseSubtr;
			if (cst2a3 === '70' || cst2a3 === '90' || cst2a4 === '900') {
				baseSubtr = rd(bruto.minus(desc).plus(freteDespesas).plus(ipiPresumido).times(D(icms.incidSubtr).div(CEM)), 2);
			} else {
				baseSubtr = rd(bruto.minus(desc).plus(freteDespesas).times(D(icms.incidSubtr).div(CEM)), 2).plus(ipiPresumido);
			}
			icmsTemporario = rd(baseSubtr.times(D(icms.aliqSubtr).div(CEM)), 2);  // PARIDADE: sobrescreve ICMSTemporario
		}
		let baseTemp;
		if (D(icms.pautaSubst).gt(0)) baseTemp = D(icms.pautaSubst).times(qf).plus(freteDespesas).plus(ctmApi);
		else if (D(icms.incidSubst).gt(0)) baseTemp = rd(bruto.minus(desc).plus(freteDespesas).times(D(icms.incidSubst).div(CEM)), 2).plus(ctmApi);
		else baseTemp = bruto.minus(desc).plus(freteDespesas).plus(ctmApi);
		const VA = baseTemp.times(D(icms.margemSubst).div(CEM));
		baseTemp = icms.aplicMVA === 'A' ? baseTemp.plus(VA) : VA;
		const icmsAuxCtm = baseTemp.times(D(ctx.ctmCliente)).div(100);
		let baseAux = icmsTemporario.plus(icmsAuxCtm).div(aliqSubst).times(100);
		valorST = currency(icmsAuxCtm);
		if (valorST.lte(0)) baseAux = ZERO;
		valorICMSST = valorST; baseICMSST = baseAux;
	}

	// ---------------------------------------------------------------- PIS / COFINS (D.5)
	const frPC = cofins.somaFreteBase === 'S' ? freteDespesas : ZERO;
	const stUnit = D(ctx.stUnitUltimaEntrada);
	const stCofins = cofins.subtrairICMSSTBaseCofins ? stUnit.times(D(item.quantidade)) : ZERO;
	const stPis = cofins.subtrairICMSSTBasePIS ? stUnit.times(D(item.quantidade)) : ZERO;
	const baseP = bruto.minus(desc).plus(frPC);
	const aliqCofins = D(cofins.aliqCofins); const aliqPis = D(cofins.aliqPIS);
	let valorCOFINS = rd(baseP.minus(stCofins).times(aliqCofins.div(CEM)), 2);
	let valorPIS = rd(baseP.minus(stPis).times(aliqPis.div(CEM)), 2);

	const incPIS = cofins.incidenciaPIS === 0;
	const incCOFINS = cofins.incidenciaCOFINS === 0;
	let baseIncidencia = ZERO;
	// PARIDADE (D.8, item 4): no Delphi estes acumuladores não são inicializados; aqui começam em 0 em cada item.
	let acumPIS = ZERO; let acumCOFINS = ZERO;

	let bP = incPIS ? fBaseICMSx : baseP;
	bP = bP.minus(stPis);
	if (!cofins.incidenciaIPIPIS) bP = bP.minus(valorIPI);
	acumPIS = acumPIS.plus(incPIS ? bP.times(aliqPis).div(CEM) : bP.minus(fValorICMSx).times(aliqPis).div(CEM));

	let bC = (!incCOFINS || !incPIS) ? baseP : fBaseICMSx;
	bC = bC.minus(stCofins);
	if (!cofins.incidenciaIPICOFINS) bC = bC.minus(valorIPI);
	acumCOFINS = acumCOFINS.plus(incCOFINS ? bC.times(aliqCofins).div(CEM) : bC.minus(fValorICMSx).times(aliqCofins).div(CEM));

	if (!incCOFINS || !incPIS) baseIncidencia = baseIncidencia.plus(fBaseICMSx.minus(fValorICMSx));
	const basePIS = baseIncidencia.gt(0) ? baseIncidencia : baseP;
	const baseCOFINS = basePIS;
	if (acumCOFINS.gt(0)) valorCOFINS = acumCOFINS;   // PARIDADE: o acumulado substitui o valor arredondado e não passa por RoundDec
	if (acumPIS.gt(0)) valorPIS = acumPIS;

	// ---------------------------------------------------------------- FCP (D.6)
	let baseFCP = ZERO; let valorFCP = ZERO;
	if (fcp.regra !== 0) {
		baseFCP = bruto.minus(desc);                    // PARIDADE: ignora BASE_ALIQUOTA da regra (D.8, item 6)
		valorFCP = rd(baseFCP.times(D(fcp.aliquota).div(CEM)), 2);
	}

	// ---------------------------------------------------------------- Total líquido (D.6)
	const valorTotalLiquido = bruto.minus(desc).plus(valorIPI).plus(valorRecolhimento).plus(valorST);

	return {
		baseIPI: currency(baseIPI), valorIPI: currency(valorIPI),
		baseICMS: currency(baseICMS), valorICMS: currency(valorICMS),
		baseDIFAL: ZERO, valorDIFAL: currency(valorDIFAL),
		valorRecolhimento: currency(valorRecolhimento),
		baseICMSST: currency(baseICMSST), valorICMSST: currency(valorICMSST),
		basePIS: currency(basePIS), valorPIS: currency(valorPIS),
		baseCOFINS: currency(baseCOFINS), valorCOFINS: currency(valorCOFINS),
		baseFCP: currency(baseFCP), valorFCP: currency(valorFCP),
		valorTotalLiquido,
	};
}

module.exports = { calcularItemImposto };
