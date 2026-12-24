const { num } = require('./numero');
const devolucaoCalc = require('./calculo/devolucao');
const ibscbsDigitado = require('./ibscbs_digitado');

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

/** Impostos que continuam pela regra no item com os outros informados (o FCP acompanha o ICMS). Pura. */
function gruposPelaRegra(grupos) {
	const lista = (Array.isArray(grupos) ? grupos : []).filter((g) => ['icms', 'ipi', 'cofins'].includes(g));
	return lista.includes('icms') ? [...lista, 'fcp'] : lista;
}

/**
 * Impostos digitados no SERVIÇO (servico.tributos do corpo; NF.pas: "Alterar a tributação do ISSQN / do Cofins"). Pura.
 * Os grupos são independentes: o que não vier continua pela regra fiscal.
 *   iss: { aliquota, reter (S|N), percentual_base (% do serviço que forma a base; vazio = o do cadastro do cliente) }
 *   pis_cofins: { cst_pis, aliquota_pis, cst_cofins, aliquota_cofins, aliquota_csll, reter (S|N), totaliza_em_csll (S|N) }
 *   ibscbs: ver ibscbs_digitado.js (o CST e a classificação são conferidos nas tabelas pelo cálculo)
 * `valor` (iss) e `valor_pis`, `valor_cofins`, `valor_csll` (pis_cofins) trazem o imposto em R$ da nota do prestador: valem
 * quando diferem do calculado só pelo arredondamento da alíquota (calculo/servico.js) e dispensam o valor mínimo de retenção.
 * @returns {{ digitados: { iss: object|null, cofins: object|null, ibscbs?: object }|null, erros: string[] }}
 */
function servicoDigitado(t, rotulo = 'Serviço') {
	const erros = [];
	if (t === undefined || t === null) return { digitados: null, erros };
	if (typeof t !== 'object' || Array.isArray(t)) return { digitados: null, erros: [`${rotulo}: tributos inválido (informe um objeto)`] };
	const grupo = (chave, nome) => {
		const g = t[chave];
		if (g === undefined || g === null) return null;
		if (typeof g !== 'object' || Array.isArray(g)) { erros.push(`${rotulo}: ${nome} inválido (informe um objeto)`); return null; }
		return g;
	};
	const perc = (v, nome) => {
		if (v === undefined || v === null || v === '') return 0;
		const x = Number(String(v).replace(',', '.'));
		if (!Number.isFinite(x) || x < 0 || x > 100) { erros.push(`${rotulo}: ${nome} inválida (${v}); informe de 0 a 100`); return 0; }
		// As colunas de mvto_servicos têm 2 casas: mais casas dariam um imposto diferente do que fica gravado
		if (Math.abs(x * 100 - Math.round(x * 100)) > 1e-6) { erros.push(`${rotulo}: ${nome} com mais de 2 casas decimais (${v})`); return 0; }
		return x;
	};
	const cst = (v, nome) => {
		const c = texto(v) || '99';
		if (!/^\d{2}$/.test(c)) erros.push(`${rotulo}: CST ${nome} inválido (${v})`);
		return c;
	};
	const sim = (v) => v === true || letra(v) === 'S';
	const i = grupo('iss', 'ISS');
	const p = grupo('pis_cofins', 'PIS/COFINS');
	const reais = (v) => (texto(v) !== '' && num(v) >= 0 ? num(v) : undefined);
	const iss = i && { aliquota: perc(i.aliquota, 'alíquota do ISS'), reter: sim(i.reter), percentualBase: perc(i.percentual_base, 'base do ISS'), ...(reais(i.valor) !== undefined ? { valorInformado: reais(i.valor) } : {}) };
	if (iss && iss.reter && !(iss.aliquota > 0) && !erros.length) erros.push(`${rotulo}: para reter o ISS, informe a alíquota`);
	const cofins = p && {
		cstPis: cst(p.cst_pis, 'do PIS'), aliquotaPis: perc(p.aliquota_pis, 'alíquota do PIS'),
		cstCofins: cst(p.cst_cofins, 'da COFINS'), aliquotaCofins: perc(p.aliquota_cofins, 'alíquota da COFINS'),
		aliquotaCsll: perc(p.aliquota_csll, 'alíquota da CSLL'), reterValor: sim(p.reter), totalizaEmCsll: sim(p.totaliza_em_csll),
	};
	const contribuicoes = p && { pis: reais(p.valor_pis), cofins: reais(p.valor_cofins), csll: reais(p.valor_csll) };
	if (contribuicoes && Object.values(contribuicoes).some((v) => v !== undefined)) Object.assign(cofins, { valoresInformados: contribuicoes, valorMinimoRetencao: 0 });
	const ibscbs = ibscbsDigitado.ler(t.ibscbs, rotulo);
	erros.push(...ibscbs.erros);
	if (erros.length || (!iss && !cofins && !ibscbs.digitado)) return { digitados: null, erros };
	return { digitados: { iss: iss || null, cofins: cofins || null, ...(ibscbs.digitado ? { ibscbs: ibscbs.digitado } : {}) }, erros };
}

/**
 * Regras do serviço com os impostos digitados por cima (código da regra 0, como o desktop grava). O que não se digita
 * continua da regra: item da lista e tributação do município (NFS-e) e o valor mínimo de retenção. Pura.
 */
function regrasDoServico(regras, digitado) {
	if (!digitado) return regras;
	const r = { ...regras };
	if (digitado.iss) r.issqn = { ...(regras.issqn || {}), regraId: 0, aliquota: digitado.iss.aliquota, reter: digitado.iss.reter, valorInformado: digitado.iss.valorInformado };
	if (digitado.cofins) r.cofins = { ...(regras.cofins || {}), regraId: 0, ...digitado.cofins };
	return r;
}

module.exports = { gruposDigitados, regrasComGrupos, itemDigitado, colunasDigitadas, regrasDigitadas, gruposPelaRegra, servicoDigitado, regrasDoServico };
