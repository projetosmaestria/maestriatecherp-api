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

/**
 * Impostos do PRODUTO digitados por grupo (item.tributos.grupos; aplicar a vários itens da nota de saída, NF.pas "para todos
 * os produtos"). Pura. Cada grupo é independente e só troca o que foi digitado; o resto do item (os outros grupos, DIFAL,
 * FCP, diferimento, CFOP, IBS/CBS) continua pela regra fiscal, ao contrário do formato inteiro (colunasDigitadas).
 *   origem: "0" a "8"
 *   icms: { cst (CST de 2 ou CSOSN de 3 dígitos, sem a origem), aliquota, incidencia (% da base; vazio = 100), aliquota_st, margem_st, incidencia_st }
 *   ipi: { cst, aliquota, tipo (A alíquota | V valor por unidade) }
 *   pis_cofins: { cst_pis, aliquota_pis, cst_cofins, aliquota_cofins }
 * @returns {{ grupos: object|null, erros: string[] }}
 */
function gruposDigitados(t, rotulo = 'Item') {
	const erros = [];
	const g = t && t.grupos;
	if (g === undefined || g === null) return { grupos: null, erros };
	if (typeof g !== 'object' || Array.isArray(g)) return { grupos: null, erros: [`${rotulo}: tributos por grupo inválidos (informe um objeto)`] };
	const grupo = (chave, nome) => {
		const v = g[chave];
		if (v === undefined || v === null) return null;
		if (typeof v !== 'object' || Array.isArray(v)) { erros.push(`${rotulo}: ${nome} inválido (informe um objeto)`); return null; }
		return v;
	};
	const n = (v, nome, max = 100, padrao = 0) => {
		if (v === undefined || v === null || v === '') return padrao;
		const x = Number(String(v).replace(',', '.'));
		if (!Number.isFinite(x) || x < 0 || x > max) { erros.push(`${rotulo}: ${nome} inválida (${v})`); return 0; }
		return x;
	};
	const cst2 = (v, nome, padrao) => {
		const c = texto(v) || padrao;
		if (c && !/^\d{2}$/.test(c)) erros.push(`${rotulo}: CST ${nome} inválido (${v})`);
		return c;
	};
	const r = {};
	if (g.origem !== undefined && g.origem !== null && g.origem !== '') {
		r.origem = texto(g.origem);
		if (!/^[0-8]$/.test(r.origem)) erros.push(`${rotulo}: origem da mercadoria inválida (${g.origem})`);
	}
	const icms = grupo('icms', 'ICMS');
	if (icms) {
		r.icms = {
			tratamento: texto(icms.cst), aliquota: n(icms.aliquota, 'alíquota do ICMS'), incidencia: n(icms.incidencia, 'base do ICMS', 100, 100),
			aliquotaSt: n(icms.aliquota_st, 'alíquota da ST'), margemSt: n(icms.margem_st, 'margem da ST', 1000), incidenciaSt: n(icms.incidencia_st, 'base da ST'),
		};
		if (!/^\d{2,3}$/.test(r.icms.tratamento)) erros.push(`${rotulo}: informe o CST (2 dígitos) ou o CSOSN (3 dígitos) do ICMS`);
	}
	const ipi = grupo('ipi', 'IPI');
	if (ipi) {
		const tipo = letra(ipi.tipo, 'A') === 'V' ? 'V' : 'A';
		r.ipi = { cst: cst2(ipi.cst, 'do IPI', ''), tipoTributacao: tipo, aliquota: n(ipi.aliquota, 'alíquota do IPI', tipo === 'V' ? 1e9 : 100) };
	}
	const pc = grupo('pis_cofins', 'PIS/COFINS');
	if (pc) {
		r.cofins = {
			cstPis: cst2(pc.cst_pis, 'do PIS', '99'), aliquotaPis: n(pc.aliquota_pis, 'alíquota do PIS'),
			cstCofins: cst2(pc.cst_cofins, 'da COFINS', '99'), aliquotaCofins: n(pc.aliquota_cofins, 'alíquota da COFINS'),
		};
	}
	return { grupos: erros.length || !Object.keys(r).length ? null : r, erros };
}

/** Regras fiscais do item com os grupos digitados por cima (o grupo digitado fica com a regra 0, como no desktop). Pura. */
function regrasComGrupos(regras, grupos) {
	if (!grupos) return regras;
	const r = { ...regras };
	const atual = regras.icms || {};
	// Só a origem num item sem CST (sem regra de ICMS): não há o que trocar, como no desktop
	if (grupos.icms || (grupos.origem !== undefined && texto(atual.tratamento))) {
		const origem = grupos.origem !== undefined ? grupos.origem : (texto(atual.origem) || texto(atual.cst).charAt(0) || '0');
		const tratamento = grupos.icms ? grupos.icms.tratamento : texto(atual.tratamento);
		r.icms = { ...atual, ...(grupos.icms || {}), regraId: 0, origem, tratamento, cst: origem + tratamento, digitada: true };
		// Com outro CST, a desoneração e o monofásico da regra não valem mais
		if (tratamento !== texto(atual.tratamento)) {
			r.icms.usarDesoneracao = false;
			if (tratamento !== '61') r.icms.monofasico = { aplica: false, aliquota: 0 };
		}
	}
	if (grupos.ipi) r.ipi = { ...(regras.ipi || {}), ...grupos.ipi, regraId: 0 };
	if (grupos.cofins) r.cofins = { ...(regras.cofins || {}), ...grupos.cofins, regraId: 0 };
	return r;
}

/** Regras do item digitado (formato de regrasDaOrigem, sem inverter o CST do IPI; IBS/CBS pela regra). Pura. */
function regrasDigitadas(linha) {
	const r = devolucaoCalc.regrasDaOrigem({ linha });
	const ipi = { ...r.ipi, cst: texto(linha.CST_IPI) };
	const icms = { ...r.icms, copiadaDaOrigem: false, digitada: true };
	return { icms, ipi, fcp: r.fcp, cofins: r.cofins, ipiDevolvido: r.ipiDevolvido, ibscbs: null };
}

module.exports = { gruposDigitados, regrasComGrupos, itemDigitado, colunasDigitadas, regrasDigitadas };
