/*
 * Modelos de documentos: IPI e ICMS-ST de cada produto do documento, como a impressão do SAX desktop
 * (VENDAS/controller/uFuncoesImpressaoOrcamento.pas, FuncaoImprimirOrca: »Q1, »N5, »Á5, »Í7). O desktop não grava esses
 * valores por item em pro_orca: recalcula na impressão com as colunas gravadas no item (alíquotas, MVA, pauta,
 * incidências e o rateio de frete/seguro/outras), e aqui é igual — nada é recalculado pelas regras atuais.
 *
 * Diferenças conscientes: o ICMS-ST negativo (subtração maior que o ST) sai zero, e as variáveis de trabalho do cálculo
 * (margem e ICMS a subtrair) começam zeradas em cada item (no desktop sobravam do item anterior).
 * O desktop ainda divide os valores pela "incidência" da impressão parcial (PercIncidencia); o SAX Web imprime o
 * documento inteiro, então não há divisão.
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((n(v) + Number.EPSILON) * 100) / 100;
const casas = (v, c) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });

/**
 * Item de pro_orca (colunas do banco) → { ipi, percentual_ipi, icms_st, icms_st_unitario }.
 * opcoes: descontoAntesDoTributo (empresas.TIPO_DESC_TRIBUT = 'I'), regimeNormal (empresas.REGIME_TRIBUT <> 'N'),
 * consumidorFinal (cad_orca.CONSUMIDOR_FINAL = 'S'), ctm (regras_icms.CTM da regra do item: 'M' ou vazio = MVA,
 * 'C' = CTM) e ctmCliente (percentual da regra de atividade do cliente, regras_ativ.CTM, no CTM).
 */
function tributosItem(o, opcoes = {}) {
	const q = n(o.QUANTIDADE);
	const fator = n(o.FATOR_QTDE) || 1;
	const desconto = n(o.DESCONTO);
	const bruto = r2(n(o.UNITARIO) * q);
	const despesas = n(o.FRETE) + n(o.SEGURO) + n(o.OUTRAS_DESP);
	const aliqIpi = n(o.ALIQ_VAL_IPI);
	const ipiPercentual = String(o.TIPO_TRIBUT_IPI || 'A').toUpperCase() !== 'V';

	// IPI (»Q1): percentual sobre o valor ou valor por unidade
	let ipi;
	if (ipiPercentual) {
		const ipiFrete = String(o.FRETE_IPI || '').toUpperCase() === 'S' ? despesas : 0;
		if (opcoes.descontoAntesDoTributo) ipi = r2(((bruto - desconto) + ipiFrete) * (aliqIpi / 100));
		else {
			let base = bruto + ipiFrete;
			if (String(o.SUBTRAI_DESCONTO_BASE_IPI || '').toUpperCase() === 'S') base -= desconto;
			ipi = r2(base * (aliqIpi / 100));
		}
	} else ipi = r2(q * fator * aliqIpi);
	const ipiNoIcms = opcoes.regimeNormal || opcoes.consumidorFinal ? ipi : 0;

	// ICMS-ST (»Í7 e, por unidade, »Á5)
	const aliqSt = n(o.ALIQ_SUBST);
	const cst = String(o.CST || '').trim();
	const ctm = String(opcoes.ctm || '').trim().toUpperCase();
	const temSt = aliqSt > 0 && !cst.endsWith('60') && !cst.endsWith('500');
	const liquido = bruto - desconto;
	const margem = n(o.MARG_SUBST) / 100;
	const aplicaMvaNoTotal = String(o.APLIC_MVA || 'A').toUpperCase() === 'A';
	let st = 0;
	if (temSt && (ctm === 'M' || ctm === '')) {
		let va = 0;
		let icmsSubtrair = 0;
		let base;
		if (n(o.PAUTA_SUBST) > 0) base = n(o.PAUTA_SUBST) * (q * fator) + despesas + ipi;
		else if (n(o.INCID_SUBST) > 0) {
			base = liquido + despesas + ipi;
			va = base * margem;
			base = (base + va) * (n(o.INCID_SUBST) / 100);
		} else {
			base = liquido + despesas + ipi;
			va = base * margem;
			base += va;
		}
		if (n(o.INCID_SUBTR) > 0) {
			base = r2(((liquido + despesas) + va) * n(o.INCID_SUBTR) / 100) + ipiNoIcms;
			icmsSubtrair = r2(r2((liquido + despesas) * n(o.INCID_SUBTR) / 100) * (n(o.ALIQ_SUBTR) / 100));
		}
		if (!aplicaMvaNoTotal) base = va;
		st = r2(base * (aliqSt / 100)) - icmsSubtrair;
	} else if (temSt && ctm === 'C') {
		let ipiCtm;
		if (ipiPercentual) {
			const frete = String(o.FRETE_IPI || '').toUpperCase() === 'S' ? despesas : 0;
			// Como o desktop: sem o desconto antes do tributo, só o valor dos produtos leva a alíquota
			ipiCtm = opcoes.descontoAntesDoTributo ? r2((frete + liquido) * (aliqIpi / 100)) : r2(frete + bruto * (aliqIpi / 100));
		} else ipiCtm = r2(q * fator * aliqIpi);
		let base;
		if (n(o.PAUTA_SUBST) > 0) base = n(o.PAUTA_SUBST) * (q * fator) + despesas + ipiCtm;
		else if (n(o.INCID_SUBST) > 0) base = r2((liquido + despesas) * (n(o.INCID_SUBST) / 100)) + ipiCtm;
		else base = liquido + despesas + ipiCtm;
		const va = base * margem;
		base = aplicaMvaNoTotal ? base + va : va;
		st = r2(base * (n(opcoes.ctmCliente) / 100));
	}
	st = Math.max(0, r2(st));
	return {
		ipi,
		percentual_ipi: aliqIpi ? (ipiPercentual ? `${casas(aliqIpi, 2)}%` : casas(aliqIpi, 4)) : '',
		icms_st: st,
		icms_st_unitario: q ? r2(st / q) : 0,
	};
}

/** Situação do produto no documento (pro_orca.APROVADO), com os nomes que o desktop imprime (»D4). */
const APROVADO_PRODUTO = { G: 'GARANTIA', C: 'CORTESIA', P: 'PRODUÇÃO', T: 'TRAZIDO', D: 'REPASSE', R: 'REPROVADO' };
/** Situação do serviço (ser_orca.APROVADO, »E4). */
const APROVADO_SERVICO = { G: 'GARANTIA', N: 'CONTRATO', C: 'CORTESIA', T: 'TRAZIDO', R: 'REPROVADO' };
const aprovado = (tabela, v) => tabela[String(v || '').trim().toUpperCase()] || 'APROVADO';

module.exports = { tributosItem, aprovado, APROVADO_PRODUTO, APROVADO_SERVICO };
