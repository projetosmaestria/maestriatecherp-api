const { arred } = require('../../fiscal/tributacao/numero');

/*
 * Impostos do XML da NF-e no item da nota de entrada (decisão 12 de 22/12/2026). Puro. Valem os do XML, e a transação
 * diz o que a API calcula pela regra fiscal no lugar deles ("calcular"):
 *   VALIDAR_REGRAS_ICMS_XML_ENTRADA  ICMS, ST e FCP      VALIDAR_REGRAS_IPI_XML_ENTRADA  IPI
 *   VALIDA_REGRA_PIS_COFINS_XML_ENT  PIS e COFINS        VALIDAR_REGRAS_CFOP_XML_ENTRADA CFOP
 * O item leva as alíquotas (formato dos impostos digitados, services/fiscal/tributacao/digitados.js) e os valores exatos
 * do XML (services/fiscal/tributacao/valores_informados.js): o cálculo da API arredonda diferente do emissor.
 */

const sim = (v) => String(v || '').trim().toUpperCase() === 'S';
const limitar = (v, max) => Math.min(Math.max(Number(v) || 0, 0), max);

/** O que a transação manda calcular pela regra em vez de usar o XML. */
function gruposCalculados(transacao) {
	const t = transacao || {};
	return [
		...(sim(t.validar_regras_icms_xml_entrada) ? ['icms'] : []),
		...(sim(t.validar_regras_ipi_xml_entrada) ? ['ipi'] : []),
		...(sim(t.valida_regra_pis_cofins_xml_ent) ? ['cofins'] : []),
	];
}

/** CST do IPI da saída do fornecedor → o da entrada (NF.pas: acima de 50 tira 50; os demais viram 49). */
function cstIpiDaEntrada(cst) {
	const n = Number(cst);
	if (!/^\d{2}$/.test(String(cst || ''))) return '';
	return n > 50 && n < 99 ? String(n - 50).padStart(2, '0') : '49';
}

const COM_ALIQUOTA = ['00', '10', '20', '30', '51', '70', '90', '900'];
const SEM_BASE = ['30', '40', '41', '50', '60', '61'];
const COM_ST = ['10', '30', '70', '90', '201', '202', '203', '900'];

/** Percentual da base do ICMS (100 = sem redução). */
function incidenciaIcms(icms, item) {
	if (SEM_BASE.includes(icms.situacao) || (icms.situacao.length === 3 && icms.situacao !== '900')) return 0;
	if (icms.pRedBC > 0) return arred(limitar(100 - icms.pRedBC, 100), 4);
	const liquido = item.total;
	if (icms.vBC > 0 && liquido > 0 && Math.abs(icms.vBC - liquido) > 0.01) return arred(limitar((icms.vBC / liquido) * 100, 100), 4);
	return 100;
}

function margemSt(icms) {
	if (icms.pMVAST > 0) return limitar(icms.pMVAST, 1000);
	return icms.vBCST > 0 && icms.vBC > 0 && icms.vBCST > icms.vBC ? arred(limitar((icms.vBCST / icms.vBC - 1) * 100, 1000), 4) : 0;
}

/** Valores do XML que substituem os do cálculo, com os grupos que a transação calcula de fora. */
function valoresExatos(item, calcular = []) {
	const v = { frete: item.frete, seguro: item.seguro, outras: item.outras };
	const { icms, ipi, pis, cofins, ii } = item;
	if (icms && !calcular.includes('icms')) {
		const st = COM_ST.includes(icms.situacao);
		v.icms = {
			base: icms.vBC, valor: icms.vICMS, valorDiferido: icms.vICMSDif, desonerado: icms.deduz_desoneracao ? icms.vICMSDeson : 0,
			creditoSimples: { aliquota: icms.pCredSN, valor: icms.vCredICMSSN },
		};
		// ST já retida antes (60 e 500) não é da nota: não soma no total
		v.icmsSt = { base: st ? icms.vBCST : 0, valor: st ? icms.vICMSST : 0 };
		v.fcp = { base: icms.vBCFCP, valor: icms.vFCP, aliquota: icms.pFCP };
		v.fcpSt = { base: icms.vBCFCPST, valor: icms.vFCPST, aliquota: icms.pFCPST };
		v.monofasico = { quantidadeBase: icms.qBCMonoRet, valor: icms.vICMSMonoRet, aliquotaAdRem: icms.adRemICMSRet };
	}
	if (!calcular.includes('ipi')) {
		v.ipi = { base: ipi ? ipi.vBC : 0, valor: ipi ? ipi.vIPI : 0, valorDevolvido: item.ipi_devolvido };
		v.ii = { base: ii ? ii.vBC : 0, valor: ii ? ii.vII : 0 };
	}
	if (!calcular.includes('cofins')) {
		v.pis = { base: pis ? pis.vBC : 0, valor: pis ? pis.vPIS : 0 };
		v.cofins = { base: cofins ? cofins.vBC : 0, valor: cofins ? cofins.vCOFINS : 0 };
	}
	if (item.ibscbs) v.ibscbs = item.ibscbs;
	return v;
}

/**
 * Impostos do item do XML para a nota. null = tudo pela regra fiscal (a transação manda, ou o item não tem ICMS no XML).
 * @returns {object|null} campos de colunasDigitadas + `calcular` (grupos pela regra) e `valores` (exatos do XML)
 */
function tributosDoItem(item, calcularTransacao = []) {
	const calcular = [...calcularTransacao];
	const { icms, ipi, pis, cofins } = item;
	if (!icms && !calcular.includes('icms')) calcular.push('icms');
	if (['icms', 'ipi', 'cofins'].every((g) => calcular.includes(g))) return null;
	const i = icms || { origem: '0', situacao: '90' };
	const porUnidade = !!ipi && !(ipi.pIPI > 0) && ipi.vUnid > 0;
	return {
		cst: `${i.origem}${i.situacao}`,
		aliquota_icms: COM_ALIQUOTA.includes(i.situacao) ? limitar(i.pICMS, 100) : 0,
		incidencia_icms: icms ? incidenciaIcms(icms, item) : 0,
		aliquota_st: icms && COM_ST.includes(i.situacao) ? limitar(i.pICMSST, 100) : 0,
		margem_st: icms && COM_ST.includes(i.situacao) ? margemSt(icms) : 0,
		incidencia_st: 0,
		aliquota_fcp: limitar(i.pFCP, 100),
		cst_ipi: ipi ? cstIpiDaEntrada(ipi.cst) : '',
		tipo_ipi: porUnidade ? 'V' : 'A',
		aliquota_ipi: ipi ? (porUnidade ? ipi.vUnid : limitar(ipi.pIPI, 100)) : 0,
		cst_pis: pis ? pis.cst : '', aliquota_pis: pis ? limitar(pis.pPIS, 100) : 0,
		cst_cofins: cofins ? cofins.cst : '', aliquota_cofins: cofins ? limitar(cofins.pCOFINS, 100) : 0,
		calcular,
		valores: valoresExatos(item, calcular),
	};
}

/** Colunas do item que não fazem parte dos impostos digitados na tela (diferimento, enquadramento, monofásico). */
function colunasExtras(item, calcular = []) {
	const c = {};
	if (item.icms && !calcular.includes('icms')) {
		if (item.icms.situacao === '51') c.DIFER = limitar(item.icms.pDif || (item.icms.vICMSDif > 0 ? 0 : item.icms.vICMS > 0 ? 0 : 100), 100);
		if (item.icms.situacao === '61') c.ALIQUOTA_ICMS_MONOFASICO = item.icms.adRemICMSRet;
	}
	if (item.ipi && !calcular.includes('ipi') && item.ipi.enquadramento) c.ENQUADRAMENTO_LEGAL_IPI = item.ipi.enquadramento.slice(0, 3);
	return c;
}

const PERCENTUAIS = ['aliquota', 'aliquotaAdRem', 'aliquotaEfetiva', 'reducao', 'diferimento'];
/** Reparte os valores do item do XML entre as linhas da nota (pesos = total de cada uma); a última leva o resto. */
function dividirValores(valores, pesos) {
	const soma = pesos.reduce((s, p) => s + p, 0);
	const partes = pesos.map(() => ({}));
	const repartir = (origem, destinos) => {
		for (const [chave, v] of Object.entries(origem)) {
			if (v && typeof v === 'object') {
				destinos.forEach((d) => { d[chave] = {}; });
				repartir(v, destinos.map((d) => d[chave]));
			} else if (typeof v !== 'number' || PERCENTUAIS.includes(chave)) {
				destinos.forEach((d) => { d[chave] = v; });
			} else {
				const casas = chave === 'quantidadeBase' ? 4 : 2;
				let usado = 0;
				destinos.forEach((d, i) => {
					d[chave] = i === destinos.length - 1 ? arred(v - usado, casas) : arred(soma > 0 ? (v * pesos[i]) / soma : v / pesos.length, casas);
					usado = arred(usado + d[chave], casas);
				});
			}
		}
	};
	repartir(valores, partes);
	return partes;
}

module.exports = { gruposCalculados, tributosDoItem, colunasExtras, valoresExatos, dividirValores, cstIpiDaEntrada };
