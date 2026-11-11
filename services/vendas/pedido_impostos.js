const codigos = require('../fiscal/tributacao/codigos');
const { arred, num } = require('../fiscal/tributacao/numero');

/*
 * Impostos gravados no orçamento/pedido/OS do SAX Web e do aplicativo (etapa 6C do cálculo de impostos, decisões 7, 10,
 * 11 e 12 de docs/fiscal/08_etapa6_proposta.md). Funções puras: montam a entrada do serviço de tributação
 * (services/fiscal/tributacao) com o que a gravação do pedido tem e convertem o resultado nas colunas que o SAX desktop
 * grava (CadOrcamentos.pas: insert de cad_orca l. 18096, de pro_orca l. 19132, de ser_orca l. 19480 e
 * TPedidoProdutoIBSCBS.salvar). Quem grava é controllers/vendas/pedido_venda_gravacao.js, dentro da transação.
 *
 * - Os impostos mandados pela tela/aplicativo são ignorados: a API recalcula (decisão 7).
 * - Presença: a tela trabalha com o código da NF-e (indPres 0–5 e 9); o banco guarda o índice do combo do desktop
 *   (9 → 6) e a leitura devolve 6 → 9 (decisão 10).
 * - TOTAL_GERAL = total da nota do cálculo (produtos − descontos + frete + seguro + outras + IPI + ICMS ST + FCP-ST
 *   somado + ICMS recolhido − desoneração + PIS/COFINS somados + serviços − retenções), como o desktop (decisão 11),
 *   mais o acréscimo financeiro (ADIC_FINANCEIRO), que a API já somava.
 * - Sem colunas novas em pro_orca (decisão 12): as que o desktop grava; IBS/CBS em pro_orca_ibscbs/ser_orca_ibscbs.
 * Diferença do desktop (erro corrigido): CLASSE_ENQUADRAMENTO_LEGAL_IPI e ENQUADRAMENTO_LEGAL_IPI gravam o valor da regra
 * (o desktop tem a condição invertida e grava sempre vazio ou nulo).
 */

const ROTULOS_PRESENCA = {
	0: 'Não se aplica', 1: 'Presencial', 2: 'Internet', 3: 'Teleatendimento', 4: 'Entrega em domicílio (NFC-e)',
	5: 'Presencial fora do estabelecimento', 9: 'Não presencial, outros',
};

const informado = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const sn = (v) => (v ? 'S' : 'N');
const texto = (v, max) => {
	const t = String(v === null || v === undefined ? '' : v);
	return max ? t.slice(0, max) : t;
};

/**
 * Presença vinda da tela/aplicativo. Aceita o código da NF-e (0–5, 9) e o índice 6 do desktop; −1 ou vazio = padrão do
 * cliente/empresa. Pura.
 * @returns {{ nfe: number, indice: number } | null | false} null = padrão; false = inválida
 */
function presencaDoCorpo(v) {
	if (!informado(v)) return null;
	const n = Number(v);
	if (n === -1) return null;
	if (n === 9 || n === 6) return { nfe: 9, indice: 6 };
	if (Number.isInteger(n) && n >= 0 && n <= 5) return { nfe: n, indice: n };
	return false;
}

/** Presença gravada (índice do desktop) → código da NF-e para a tela; null quando desconhecida. Pura. */
const presencaParaTela = (indice) => (informado(indice) ? codigos.presencaDoIndice(indice) : null);

/** Consumidor final da tela (S/N; booleano aceito); null = o do cadastro; false = inválido. Pura. */
function consumidorDoCorpo(v) {
	if (!informado(v) && v !== false) return null;
	if (v === true || String(v).toUpperCase() === 'S') return 'S';
	if (v === false || String(v).toUpperCase() === 'N') return 'N';
	return false;
}

/**
 * Entrada do POST /fiscal/impostos a partir do pedido (pura).
 * @param {object} p
 * @param {number} p.filial @param {number} p.cliente @param {number} [p.transacao] 0 = sem transação
 * @param {'S'|'N'|null} [p.consumidorFinal] @param {number|null} [p.presenca] código da NF-e
 * @param {string} [p.frete] letra do desktop (C, F, T, R, D, S)
 * @param {object} p.despesas `{ frete, seguro, outras }` do cabeçalho (rateados entre os produtos)
 * @param {object[]} p.produtos `{ sequencia, produto, quantidade, unitario, desconto }` (desconto já com o rateio do geral)
 * @param {object[]} p.servicos `{ sequencia, servico, quantidade, unitario, desconto }`
 * @param {object} [p.subtrair] caixas do pedido `{ iss, inss, irrf, csll }` (SUBTR_*)
 * @param {string} [p.data] data de emissão (AAAA-MM-DD)
 * @param {boolean} [p.tributos] false = caixa "Tributos" desmarcada (cad_orca.TRIBUTOS = 'N')
 */
function entradaDoCalculo(p) {
	const entrada = {
		empresa_id: Number(p.filial) || 0,
		cliente_id: Number(p.cliente) || 0,
		produtos: (p.produtos || []).map((i) => ({
			sequencia: i.sequencia, produto: i.produto, quantidade: num(i.quantidade), valor_unitario: num(i.unitario), desconto: arred(num(i.desconto)),
		})),
		servicos: (p.servicos || []).map((s) => ({
			sequencia: s.sequencia, servico: s.servico, quantidade: num(s.quantidade), valor_unitario: num(s.unitario), desconto: arred(num(s.desconto)), status: 'A',
		})),
	};
	if (Number(p.transacao) > 0) entrada.transacao = Number(p.transacao);
	if (p.consumidorFinal === 'S' || p.consumidorFinal === 'N') entrada.consumidor_final = p.consumidorFinal;
	if (p.presenca !== null && p.presenca !== undefined) entrada.presenca = p.presenca;
	const modFrete = codigos.freteDaLetra(p.frete);
	if (modFrete !== null) entrada.frete = modFrete;
	if (p.data) entrada.data_emissao = p.data;
	// Caixa "Tributos" desmarcada (cad_orca.TRIBUTOS = 'N'): o cálculo zera ICMS, IPI, PIS/COFINS, ISS e retenções e
	// calcula o IBS/CBS pela regra (ponto 14 do fiscal)
	if (p.tributos === false) entrada.tributos = 'N';
	const d = p.despesas || {};
	if (entrada.produtos.length) entrada.cabecalho = { frete: arred(num(d.frete)), seguro: arred(num(d.seguro)), outras: arred(num(d.outras)) };
	if (entrada.servicos.length && p.subtrair) {
		entrada.servico = { subtrair: Object.fromEntries(Object.entries(p.subtrair).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v ? 'S' : 'N'])) };
	}
	return entrada;
}

/** Item de produto calculado (com `regras`, opção incluirRegras) → colunas de pro_orca. Pura. */
function colunasProduto(it) {
	const r = it.regras || {};
	const rIcms = r.icms || {};
	const rIpi = r.ipi || {};
	const rFcp = r.fcp || {};
	const rCofins = r.cofins || {};
	const regra = it.regra || {};
	const icms = it.icms || {};
	const st = it.icmsSt || {};
	const sub = it.icmsSubtracao || {};
	const ipi = it.ipi || {};
	const fcp = it.fcp || {};
	const difal = it.difal || {};
	const pis = it.pis || {};
	const cofins = it.cofins || {};
	return {
		// ICMS e ST
		REGRA_ICMS: num(icms.regraId), CST: texto(icms.cst, 4), IND_ALIQ_ECF: texto(rIcms.indiceEcf, 2),
		ALIQ_ICMS: num(icms.aliquota), REC_ICMS: num(rIcms.recolhimento), INCI_ICMS: num(icms.incidencia), DIFER: num(icms.diferimento),
		JUST_ICMS: texto(rIcms.justificativa), BASE_ICMS: num(icms.base), VALOR_ICMS: num(icms.valor),
		CREDITAR_ICMS: texto(rIcms.creditoIcms || 'S', 1), CREDITAR_ICMSST: texto(rIcms.creditoIcmsSt || 'S', 1),
		ALIQ_SUBST: num(st.aliquota), INCID_SUBST: num(regra.incidenciaSt), MARG_SUBST: num(st.margem), PAUTA_SUBST: num(st.pauta),
		APLIC_MVA: rIcms.aplicacaoMva === 'B' ? 'B' : 'A', ALIQ_SUBTR: num(sub.aliquota), INCID_SUBTR: num(sub.incidencia),
		JUST_SUBST: texto(rIcms.justificativaSt),
		BASE_CALCULO_ALIQUOTA_ICMSST: rIcms.baseCalculoSt || 'UNICA', SOMAR_FCP_BASE_CALCULO_ICMSST: sn(rIcms.somarFcpBaseSt),
		SOMAR_TOTAL_IPI_BASE_ICMSST: sn(rIcms.somarIpiBaseSt), SOMAR_IPI_BASE_ICMS_PRESUMIDO: sn(rIcms.somarIpiBaseIcmsPresumido),
		// DIFAL (como o formato antigo: a alíquota interna aplicada, ou a da regra quando não se aplica)
		ALIQUOTA_DIFAL: difal.aplica ? num(difal.aliquotaInterna) : num(regra.aliquotaDifal),
		INCIDENCIA_DIFAL: num(regra.incidenciaDifal), CALCULAR_ALIQUOTA_DIFAL: sn(rIcms.calcularDifal),
		BASE_CALCULO_ALIQUOTA_DIFAL: rIcms.baseDifal === 'DUPLA' ? 'DUPLA' : 'UNICA',
		// IPI (decisão 3 do levantamento 05: ALIQ_VAL_IPI é sempre a alíquota, % ou R$ por unidade; zero é zero)
		REGRA_IPI: num(ipi.regraId), CST_IPI: texto(ipi.cst, 2), TIPO_TRIBUT_IPI: ipi.tipoTributacao === 'V' ? 'V' : 'A',
		ALIQ_VAL_IPI: num(ipi.aliquota), FRETE_IPI: sn(rIpi.fretePorDentro), JUST_IPI: texto(rIpi.justificativa),
		CREDITAR_IPI: texto(rIpi.credito || 'S', 1), SUBTRAI_DESCONTO_BASE_IPI: sn(regra.subtrairDescontoBaseIpi),
		CLASSE_ENQUADRAMENTO_LEGAL_IPI: rIpi.classeEnquadramento ? texto(rIpi.classeEnquadramento, 5) : null,
		ENQUADRAMENTO_LEGAL_IPI: rIpi.enquadramento ? texto(rIpi.enquadramento, 3) : null,
		// FCP (a alíquota da regra, como o desktop, também quando vai para o FCP-ST)
		REGRA_FCP: num(fcp.regraId), ALIQ_FCP: num(fcp.regraId ? rFcp.aliquota : fcp.aliquota),
		BASE_ALIQUOTA_FCP: rFcp.baseAliquota === 'BASE_ICMSST_DIFAL' ? 'BASE_ICMSST_DIFAL' : 'BASE_ICMS',
		SOMAR_FCP_TOTAL_NOTA_FISCAL: sn(rFcp.somarTotalNota),
		// PIS/COFINS
		REGRA_COFINS: num(it.pisCofins && it.pisCofins.regraId), ALIQ_PIS: num(pis.aliquota), ALIQ_COFINS: num(cofins.aliquota),
		CST_PIS: texto(pis.cst || '99', 2), CST_COFINS: texto(cofins.cst || '99', 2),
		JUST_PISPASEP: texto(rCofins.justificativaPis), JUST_COFINS: texto(rCofins.justificativaCofins),
		RETER_COFINS: sn(rCofins.reterValor), INCIDENCIA_PIS: num(regra.incidenciaPis), INCIDENCIA_COFINS: num(regra.incidenciaCofins),
		INCIDENCIA_IPI_PIS: sn(rCofins.ipiNaBasePis !== false), INCIDENCIA_IPI_COFINS: sn(rCofins.ipiNaBaseCofins !== false),
		INCIDENCIA_II_PIS: sn(rCofins.iiNaBasePis !== false), INCIDENCIA_II_COFINS: sn(rCofins.iiNaBaseCofins !== false),
		INCIDENCIA_OUTRAS_PIS: sn(rCofins.outrasDespesasNaBasePis !== false), INCIDENCIA_OUTRAS_COFINS: sn(rCofins.outrasDespesasNaBaseCofins !== false),
		SOMAR_PIS_TOTAL_NOTA_FISCAL: sn(rCofins.somarPisTotalNota), SOMAR_COFINS_TOTAL_NOTA_FISCAL: sn(rCofins.somarCofinsTotalNota),
		SUBTRAIR_ICMSST_BASE_PIS: sn(rCofins.subtrairIcmsStBasePis), SUBTRAIR_ICMSST_BASE_COFINS: sn(rCofins.subtrairIcmsStBaseCofins),
		// Despesas rateadas no item
		FRETE: num(it.frete), SEGURO: num(it.seguro), OUTRAS_DESP: num(it.outras),
	};
}

/** Colunas de impostos de pro_orca zeradas (item fora do cálculo, pedido sem cálculo): tudo zerado. Pura. */
function colunasProdutoSemImpostos() {
	return colunasProduto({});
}

/** Linha de serviço calculada → colunas de ser_orca (o que o desktop grava). Pura. */
function colunasServico(it) {
	const rCofins = (it.regras && it.regras.cofins) || {};
	const iss = it.iss || {};
	return {
		REGRA_ISSQN: num(iss.regraId), ALIQ_ISSQN: num(iss.aliquota), RETER_ISSQN: sn(iss.reter),
		REGRA_COFINS: num(it.pisCofins && it.pisCofins.regraId), CST_PIS: texto((it.pis && it.pis.cst) || '99', 2),
		CST_COFINS: texto((it.cofins && it.cofins.cst) || '99', 2), ALIQ_PIS: num(it.pis && it.pis.aliquota),
		ALIQ_COFINS: num(it.cofins && it.cofins.aliquota), ALIQ_CSLL: num(it.csll && it.csll.aliquota),
		JUST_PISPASEP: texto(rCofins.justificativaPis), JUST_COFINS: texto(rCofins.justificativaCofins), JUST_CSLL: texto(rCofins.justificativaCsll),
	};
}

/** IBS/CBS calculado do item → linha de pro_orca_ibscbs/ser_orca_ibscbs (como TPedidoProdutoIBSCBS.salvar). Pura. */
function linhaIbsCbs(calculado) {
	const ib = calculado || {};
	const t = (k) => ib[k] || {};
	const reg = ib.regular || {};
	const regT = (k) => reg[k] || {};
	return {
		REGRA_IBSCBS_ID: num(ib.regraId) > 0 ? num(ib.regraId) : null,
		SITUACAO_TRIBUTARIA_IBSCBS: texto(ib.cst) || '000',
		CLASSIFICACAO_TRIBUTARIA_IBSCBS: texto(ib.classificacaoTributaria, 6),
		VALOR_BASE_CALCULO: num(ib.base),
		ALIQUOTA_IBS_ESTADUAL: num(t('ibsEstadual').aliquota), ALIQUOTA_IBS_MUNICIPAL: num(t('ibsMunicipal').aliquota), ALIQUOTA_CBS: num(t('cbs').aliquota),
		REDUCAO_ALIQUOTA_IBS_ESTADUAL: num(t('ibsEstadual').reducao), REDUCAO_ALIQUOTA_IBS_MUNICIPAL: num(t('ibsMunicipal').reducao), REDUCAO_ALIQUOTA_CBS: num(t('cbs').reducao),
		ALIQUOTA_EFETIVA_IBS_ESTADUAL: num(t('ibsEstadual').aliquotaEfetiva), ALIQUOTA_EFETIVA_IBS_MUNICIPAL: num(t('ibsMunicipal').aliquotaEfetiva), ALIQUOTA_EFETIVA_CBS: num(t('cbs').aliquotaEfetiva),
		DIFERIMENTO_IBS_ESTADUAL: num(t('ibsEstadual').diferimento), DIFERIMENTO_IBS_MUNICIPAL: num(t('ibsMunicipal').diferimento), DIFERIMENTO_CBS: num(t('cbs').diferimento),
		DEVOLUCAO_IBS_ESTADUAL: t('ibsEstadual').devolucao === 'S' ? 'S' : 'N', DEVOLUCAO_IBS_MUNICIPAL: t('ibsMunicipal').devolucao === 'S' ? 'S' : 'N', DEVOLUCAO_CBS: t('cbs').devolucao === 'S' ? 'S' : 'N',
		VALOR_IBS_ESTADUAL: num(t('ibsEstadual').valor), VALOR_IBS_MUNICIPAL: num(t('ibsMunicipal').valor), VALOR_CBS: num(t('cbs').valor),
		VALOR_DIFERIMENTO_IBS_ESTADUAL: num(t('ibsEstadual').valorDiferido), VALOR_DIFERIMENTO_IBS_MUNICIPAL: num(t('ibsMunicipal').valorDiferido), VALOR_DIFERIMENTO_CBS: num(t('cbs').valorDiferido),
		VALOR_DEVOLUCAO_IBS_ESTADUAL: num(t('ibsEstadual').valorDevolvido), VALOR_DEVOLUCAO_IBS_MUNICIPAL: num(t('ibsMunicipal').valorDevolvido), VALOR_DEVOLUCAO_CBS: num(t('cbs').valorDevolvido),
		SITUACAO_TRIBUTARIA_REGULAR_ID: texto(reg.cst) || '000',
		CLASSIFICACAO_TRIBUT_REGULAR_ID: texto(reg.classificacaoTributaria, 6),
		ALIQUOTA_IBS_ESTADUAL_REGULAR: num(regT('ibsEstadual').aliquota), ALIQUOTA_IBS_MUNICIPAL_REGULAR: num(regT('ibsMunicipal').aliquota), ALIQUOTA_CBS_REGULAR: num(regT('cbs').aliquota),
		VALOR_IBS_ESTADUAL_REGULAR: num(regT('ibsEstadual').valor), VALOR_IBS_MUNICIPAL_REGULAR: num(regT('ibsMunicipal').valor), VALOR_CBS_REGULAR: num(regT('cbs').valor),
	};
}

/** Colunas de impostos de cad_orca zeradas (pedido sem itens). Pura. */
const CABECALHO_ZERADO = Object.freeze({
	BASE_IPI: 0, TOTAL_IPI: 0, BASE_ICMS_SUB: 0, VALOR_ICMS_SUB: 0, VALOR_ICMS_REC: 0, BASE_FCP: 0, VALOR_FCP: 0, BASE_FCPST: 0, VALOR_FCPST: 0,
	BASE_ISSQN: 0, ISSQN: 0, ISSQN_RETIDO: 0, INSS: 0, IRRF: 0, PIS_DEST: 0, COFINS_DEST: 0, CSLL_DEST: 0, PIS_SUBTR: 0, COFINS_SUBTR: 0, CSLL_SUBTR: 0,
});

/**
 * Totais do cálculo → colunas de impostos de cad_orca (como o insert do desktop). PIS/COFINS/CSLL_DEST são os dos
 * serviços (os campos do quadro de serviços do desktop); *_SUBTR ficam 0, como o desktop grava. Pura.
 */
function cabecalhoImpostos(r) {
	const p = (r && r.produtos && r.produtos.totais) || {};
	const s = (r && r.servicos && r.servicos.totais) || {};
	return {
		...CABECALHO_ZERADO,
		BASE_IPI: num(p.baseIpi), TOTAL_IPI: num(p.ipi),
		BASE_ICMS_SUB: num(p.baseIcmsSt), VALOR_ICMS_SUB: num(p.icmsSt), VALOR_ICMS_REC: num(p.icmsRecolhido),
		BASE_FCP: num(p.baseFcp), VALOR_FCP: num(p.fcp), BASE_FCPST: num(p.baseFcpSt), VALOR_FCPST: num(p.fcpSt),
		BASE_ISSQN: num(s.baseIss), ISSQN: num(s.iss), ISSQN_RETIDO: num(s.issRetido),
		INSS: num(s.inss && s.inss.valor), IRRF: num(s.irrf && s.irrf.valor),
		PIS_DEST: num(s.pis), COFINS_DEST: num(s.cofins), CSLL_DEST: num(s.csll),
	};
}

/**
 * TOTAL_GERAL do pedido (decisão 11). Com o cálculo: total da nota + acréscimo financeiro; frete, seguro e outras entram
 * pelo cálculo dos produtos (pedido só de serviços: somados aqui). Sem cálculo (pedido sem itens): produtos + serviços −
 * descontos + frete + seguro + outras + acréscimo. Pura.
 */
function totalGeral({ resultado = null, totaisItens, despesas = {}, acrescimo = 0, temProdutos = true }) {
	const d = num(despesas.frete) + num(despesas.seguro) + num(despesas.outras);
	if (resultado && resultado.total) return arred(num(resultado.total.total) + (temProdutos ? 0 : d) + num(acrescimo));
	const t = totaisItens || {};
	return arred(num(t.TOTAL_PRODUTOS) + num(t.TOTAL_SERVICOS) - num(t.DESC_PROD) - num(t.DESC_SERV) + d + num(acrescimo));
}

module.exports = {
	ROTULOS_PRESENCA, presencaDoCorpo, presencaParaTela, consumidorDoCorpo, entradaDoCalculo, colunasProduto, colunasProdutoSemImpostos,
	colunasServico, linhaIbsCbs, CABECALHO_ZERADO, cabecalhoImpostos, totalGeral,
};
