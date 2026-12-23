const { num } = require('./numero');
const devolucaoCalc = require('./calculo/devolucao');

/*
 * Impostos digitados no item (decisão 3 da etapa 0 do faturamento, 05/12/2026): como no desktop, o item com REGRA_ICMS = 0
 * e CST preenchido tem os impostos digitados na grade. Usado pela gravação da nota (nota.js, que relê o item gravado) e
 * pelo POST /fiscal/impostos (produtos[].tributos, para a tela mostrar o cálculo antes de gravar). A permissão (033.19 ou
 * transação de impostos digitados) é conferida por quem grava.
 */

const texto = (v, max) => {
	const t = String(v === null || v === undefined ? '' : v).trim();
	return max ? t.slice(0, max) : t;
};
const letra = (v, padrao = '') => texto(v).toUpperCase().charAt(0) || padrao;

/** Item digitado? REGRA_ICMS = 0 e CST com origem + situação (3 ou 4 caracteres). Pura. */
function itemDigitado(linha) {
	return !!linha && !(num(linha.REGRA_ICMS) > 0) && texto(linha.CST).length >= 3;
}

/**
 * Impostos digitados do corpo (item.tributos) → colunas de mvto_produtos gravadas no item antes do cálculo. Pura.
 * Campos aceitos: cst (origem + CST/CSOSN, 3 ou 4 dígitos), aliquota_icms, incidencia_icms (% da base; 100 = sem
 * redução), aliquota_st, margem_st, incidencia_st, cst_ipi, aliquota_ipi, tipo_ipi (A alíquota | V valor por unidade),
 * cst_pis, aliquota_pis, cst_cofins, aliquota_cofins, aliquota_fcp.
 * @returns {{ colunas: object|null, erros: string[] }}
 */
function colunasDigitadas(t, rotulo = 'Item') {
	const erros = [];
	if (!t || typeof t !== 'object') return { colunas: null, erros };
	const n = (campo, max = 100) => {
		const v = t[campo];
		if (v === undefined || v === null || v === '') return 0;
		const x = Number(String(v).replace(',', '.'));
		if (!Number.isFinite(x) || x < 0 || x > max) { erros.push(`${rotulo}: ${campo.replace(/_/g, ' ')} inválido (${v})`); return 0; }
		return x;
	};
	const cst = texto(t.cst).replace(/\D/g, '');
	if (!/^\d{3,4}$/.test(cst)) erros.push(`${rotulo}: informe o CST do ICMS com a origem (ex.: 000, 010, 0102)`);
	const cstIpi = texto(t.cst_ipi).replace(/\D/g, '');
	const cstPis = texto(t.cst_pis).replace(/\D/g, '') || '99';
	const cstCofins = texto(t.cst_cofins).replace(/\D/g, '') || '99';
	if (cstIpi && !/^\d{2}$/.test(cstIpi)) erros.push(`${rotulo}: CST do IPI inválido (${t.cst_ipi})`);
	if (!/^\d{2}$/.test(cstPis)) erros.push(`${rotulo}: CST do PIS inválido (${t.cst_pis})`);
	if (!/^\d{2}$/.test(cstCofins)) erros.push(`${rotulo}: CST da COFINS inválido (${t.cst_cofins})`);
	const tipoIpi = letra(t.tipo_ipi, 'A') === 'V' ? 'V' : 'A';
	const incidencia = t.incidencia_icms === undefined || t.incidencia_icms === null || t.incidencia_icms === '' ? 100 : n('incidencia_icms');
	const colunas = {
		REGRA_ICMS: 0, CST: cst, ALIQ_ICMS: n('aliquota_icms'), INCI_ICMS: incidencia, REC_ICMS: 0, DIFER: 0,
		ALIQ_SUBST: n('aliquota_st'), MARG_SUBST: n('margem_st', 1000), INCID_SUBST: n('incidencia_st'),
		REGRA_IPI: 0, CST_IPI: cstIpi, TIPO_TRIBUT_IPI: tipoIpi, ALIQ_VAL_IPI: n('aliquota_ipi', tipoIpi === 'V' ? 1e9 : 100),
		REGRA_COFINS: 0, CST_PIS: cstPis, ALIQ_PIS: n('aliquota_pis'), CST_COFINS: cstCofins, ALIQ_COFINS: n('aliquota_cofins'),
		REGRA_FCP: 0, ALIQ_FCP: n('aliquota_fcp'),
	};
	return { colunas: erros.length ? null : colunas, erros };
}

/** Regras do item digitado (formato de regrasDaOrigem, sem inverter o CST do IPI; IBS/CBS pela regra). Pura. */
function regrasDigitadas(linha) {
	const r = devolucaoCalc.regrasDaOrigem({ linha });
	const ipi = { ...r.ipi, cst: texto(linha.CST_IPI) };
	const icms = { ...r.icms, copiadaDaOrigem: false, digitada: true };
	return { icms, ipi, fcp: r.fcp, cofins: r.cofins, ipiDevolvido: r.ipiDevolvido, ibscbs: null };
}

/** Impostos que continuam pela regra no item com os outros informados (o FCP acompanha o ICMS). Pura. */
function gruposPelaRegra(grupos) {
	const lista = (Array.isArray(grupos) ? grupos : []).filter((g) => ['icms', 'ipi', 'cofins'].includes(g));
	return lista.includes('icms') ? [...lista, 'fcp'] : lista;
}

module.exports = { itemDigitado, colunasDigitadas, regrasDigitadas, gruposPelaRegra };
