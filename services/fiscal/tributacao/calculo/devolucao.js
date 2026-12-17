const { num, arred } = require('../numero');
const regraIcms = require('../regras/icms');
const regraIpi = require('../regras/ipi');
const regraFcp = require('../regras/fcp');
const regraCofins = require('../regras/cofins');
const regraIbsCbs = require('../regras/ibscbs');

/*
 * Devolução e retorno COM a nota de origem (etapa 4; decisão 2 da etapa 1): o item copia regra, CST, alíquotas,
 * reduções, MVA etc. do item da nota de origem em todos os impostos, como o desktop. Funções puras; a leitura do item de
 * origem fica em ../devolucao.js.
 *
 * Como o desktop faz (NF.pas):
 * - Ao escolher a nota de origem (transação com REFERENCIAR = 'S', l. 22357-22720) a tela copia de `mvto_produtos` do
 *   item de origem: IPI (regra, CST invertido entre entrada e saída, tipo, alíquota, frete na base, subtrair desconto,
 *   IPI devolvido, enquadramento), ICMS (regra, CST, alíquota, incidência, diferimento, recolhido, ST: alíquota,
 *   incidência, MVA, aplicação, pauta, ICMS a subtrair; DIFAL; base dupla da ST; monofásico), PIS/COFINS (regra, CST,
 *   alíquotas, incidências, frete na base, reter, somar no total, subtrair a ST) e FCP (só com alíquota de ICMS > 0,
 *   com a base e o "somar no total" da regra de FCP). Quantidade e unitário na unidade de venda
 *   (QUANTIDADE ÷ FATOR_QTDE, VALOR_UNITARIO × FATOR_QTDE) e o desconto do item.
 * - Os valores NÃO são copiados: TotalizaProd e a gravação (UTributos.NewRecalcular_Tributos) recalculam bases e
 *   valores com as alíquotas copiadas sobre a quantidade devolvida. Na devolução parcial por percentual
 *   (CurrencyEdit95, l. 21485-21510) a quantidade é a de origem × percentual e o desconto é proporcional à quantidade.
 *   Aqui: recalculado com as alíquotas copiadas (como o desktop) e, para conferência, os tributos gravados no item de
 *   origem proporcionais à quantidade devolvida (`tributosProporcionais`).
 * - Devolução de compra (saída) com regime diferente entre origem e destino (bRecalcDevolucao, l. 22858): o ICMS vem
 *   da regra de devolução (RegraICMS_Devolucao), os demais impostos continuam copiados.
 * - Saldo: a quantidade não pode passar da quantidade de origem menos o já devolvido em outras notas
 *   (edtQtdeProdKeyPress, l. 42230-42263: soma por produto das notas com NF_DEVOLVIDA = origem).
 * - O CFOP não é copiado: o desktop busca a regra de CFOP de novo (CFOPFatur, l. 22711); aqui também.
 *
 * Diferenças do desktop (erros corrigidos; lista para a equipe do desktop):
 * 1. Flags da base do ICMS (somar PIS/COFINS/II/frete, subtrair desconto, cálculo de importação, IPI na base da ST e do
 *    presumido) lidas do item de origem, como foram gravadas; o desktop relia a regra pelo código (TRegraICMS.Create),
 *    com o cadastro de hoje. Coluna nula = padrão de "sem regra".
 * 2. Desoneração desligada na devolução copiada: o desktop gravava o DIFERIMENTO na coluna de desoneração
 *    (`VAR_DESONERACAO := DIFER`, l. 22417) e não copiava USAR_DESONERACAO.
 * 3. PIS/COFINS "IPI/II/outras não incidem": campo vazio = incide (decisão 1 da etapa 2), também na cópia; o desktop
 *    copiava com `= 'S'` (vazio = não incide), diferente da busca da regra.
 * 4. FCP copiado com ICMS ou ST (alíquota > 0); na carga o desktop olhava só o ICMS (o recálculo olhava os dois).
 * 5. Saldo conferido por item de origem (ou por produto quando a devolução não diz o item), com a quantidade
 *    fracionária; o desktop somava por produto e truncava o já devolvido (AsInteger).
 * 6. Regime diferente sem regra de devolução: mantém o ICMS copiado e avisa (o desktop zerava o ICMS e deixava o CST
 *    vazio, l. 6966 e uFuncoesRegrasImpostos l. 1489).
 * 7. IBS/CBS: copiado de `mvto_produtos_ibscbs` do item de origem (decisão 2: todos os impostos). O desktop buscava a
 *    regra de IBS/CBS de novo na devolução (calcularIBSCBS não lê a nota de origem). Sem o registro (notas antes de
 *    28/10/2025), vale a busca da regra.
 * 8. Ponto 17 do fiscal (aprovado em 11/11/2026): na devolução de VENDA com a nota de origem (transação D de entrada),
 *    o IPI sai como IPI devolvido (vIPIDevol, grupo impostoDevol da NF-e) por padrão; o desktop copiava a marcação
 *    IPI_DEVOLVIDO do item de origem (que na venda é sempre N, então a devolução saía com o IPI em vIPI). O
 *    `ipi_devolvido` informado no item prevalece. Retorno e devolução de compra continuam copiando a marcação.
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim();
const maiuscula = (v) => texto(v).toUpperCase();
const sim = (v) => maiuscula(v) === 'S';
/** Flag S/N com padrão para coluna nula/vazia. */
const flag = (v, padrao) => (texto(v) === '' ? padrao : sim(v));

/** CST do IPI convertido entre entrada e saída (regras/ipi.inverterCstIpi; NF.pas l. 22374-22383). */
const { inverterCstIpi } = regraIpi;

/**
 * Linha do banco (mvto_produtos + mvto_tributos + mvto_produtos_ibscbs + regras_fcp) no formato usado aqui. Pura.
 * @param {object} l linha de ../devolucao.js (nomes das colunas em maiúsculas; ver SQL lá)
 * @param {object} [extra]
 * @param {object|null} [extra.ibscbs] linha de mvto_produtos_ibscbs (com REGIME_TRIBUTACAO da situação), ou null
 * @param {number} [extra.devolvidaBase] quantidade (unidade de estoque) já devolvida em outras notas
 * @returns {object} item de origem normalizado
 */
function normalizarOrigem(l, { ibscbs = null, devolvidaBase = 0 } = {}) {
	const fator = num(l.FATOR_QTDE) || 1;
	const quantidadeBase = num(l.QUANTIDADE);
	return {
		notaId: num(l.CHAVE_MVTO),
		// Emissão da nota de origem (IBS/CBS na base do ICMS só quando a origem é de 2027 em diante; produtos.js)
		dataEmissao: l.NOTA_DATA_EMISSAO || null,
		item: num(l.ITEM),
		movimentoId: num(l.CODIGO),
		filial: num(l.FILIAL),
		transacao: num(l.TRANSACAO),
		produto: num(l.PRODUTO),
		grade: num(l.GRADE),
		padronizado: num(l.PADRONIZADO),
		fatorQtde: fator,
		quantidadeBase,
		quantidade: quantidadeBase / fator,
		valorUnitario: num(l.VALOR_UNITARIO) * fator,
		desconto: num(l.VALOR_DESCONTO),
		total: num(l.TOTAL),
		frete: num(l.FRETE),
		seguro: num(l.SEGURO),
		outras: num(l.OUTRAS_DESP),
		devolvidaBase: num(devolvidaBase),
		linha: l,
		ibscbs,
	};
}

/** Regra de ICMS no formato de regras/icms.js a partir do item de origem. */
function icmsDaOrigem(l, ctm = '') {
	const cst = texto(l.CST);
	const origem = cst.charAt(0);
	const tratamento = cst.slice(1);
	const base = regraIcms.semRegra(origem);
	const baseSt = maiuscula(l.BASE_CALCULO_ALIQUOTA_ICMSST);
	return {
		...base,
		regraId: num(l.REGRA_ICMS),
		origem,
		tratamento,
		cst,
		indiceEcf: texto(l.IND_ALIQ_ECF),
		creditoIcms: maiuscula(l.CREDITAR_ICMS).charAt(0) || 'S',
		creditoIcmsSt: maiuscula(l.CREDITAR_ICMSST).charAt(0) || 'S',
		aliquota: num(l.ALIQ_ICMS),
		recolhimento: num(l.REC_ICMS),
		incidencia: num(l.INCI_ICMS),
		diferimento: num(l.DIFER),
		justificativa: texto(l.JUST_ICMS),
		aliquotaSt: num(l.ALIQ_SUBST),
		incidenciaSt: num(l.INCID_SUBST),
		margemSt: num(l.MARG_SUBST),
		aplicacaoMva: maiuscula(l.APLIC_MVA).charAt(0) || 'A',
		pautaSt: num(l.PAUTA_SUBST),
		aliquotaSubtracao: num(l.ALIQ_SUBTR),
		incidenciaSubtracao: num(l.INCID_SUBTR),
		justificativaSt: texto(l.JUST_SUBST),
		calcularDifal: sim(l.CALCULAR_ALIQUOTA_DIFAL),
		aliquotaDifal: num(l.ALIQUOTA_DIFAL),
		incidenciaDifal: l.INCIDENCIA_DIFAL === null || l.INCIDENCIA_DIFAL === undefined ? 100 : num(l.INCIDENCIA_DIFAL),
		baseDifal: maiuscula(l.BASE_CALCULO_ALIQUOTA_DIFAL) === 'DUPLA' ? 'DUPLA' : 'UNICA',
		baseCalculoSt: ['DUPLA_1', 'DUPLA_2', 'DUPLA_3', 'DUPLA_4'].includes(baseSt) ? baseSt : 'UNICA',
		somarFcpBaseSt: sim(l.SOMAR_FCP_BASE_CALCULO_ICMSST),
		somarIpiBaseSt: sim(l.SOMAR_TOTAL_IPI_BASE_ICMSST),
		somarPisBaseIcms: sim(l.SOMA_PIS_BASE_ICMS),
		somarCofinsBaseIcms: sim(l.SOMA_COFINS_BASE_ICMS),
		somarIiBaseIcms: sim(l.SOMA_II_BASE_ICMS),
		importacaoBaseIcms: sim(l.CALCULO_IMPORTACAO_BASE_ICMS),
		importacaoTotalNfIgualBaseIcms: sim(l.CALCULO_IMPORTACAO_TOTAL_NF),
		somarFreteBaseIcms: flag(l.SOMA_FRETE_BASE_ICMS, base.somarFreteBaseIcms),
		subtrairDescontoBaseIcms: sim(l.SUBTRAIR_DESCONTO_BASE_ICMS),
		somarIpiBaseIcmsPresumido: sim(l.SOMAR_IPI_BASE_ICMS_PRESUMIDO),
		usarDesoneracao: false,
		monofasico: { aplica: tratamento === '61', aliquota: tratamento === '61' ? num(l.ALIQUOTA_ICMS_MONOFASICO) : 0 },
		ctm: maiuscula(ctm),
		copiadaDaOrigem: true,
	};
}

/** Regra de IPI/II no formato de regras/ipi.js (CST invertido; TEC 0, como a tela, l. 22546). */
function ipiDaOrigem(l) {
	return {
		...regraIpi.SEM_REGRA,
		regraId: num(l.REGRA_IPI),
		credito: maiuscula(l.CREDITAR_IPI).charAt(0) || 'S',
		cst: inverterCstIpi(l.CST_IPI),
		tipoTributacao: maiuscula(l.TIPO_TRIBUT_IPI) === 'V' ? 'V' : 'A',
		aliquota: num(l.ALIQ_VAL_IPI),
		fretePorDentro: sim(l.FRETE_IPI),
		subtrairDescontoBase: sim(l.SUBTRAI_DESCONTO_BASE_IPI),
		justificativa: texto(l.JUST_IPI),
		tec: 0,
		classeEnquadramento: texto(l.CLASSE_ENQUADRAMENTO_LEGAL_IPI),
		enquadramento: texto(l.ENQUADRAMENTO_LEGAL_IPI),
		iiIncideTotalProdutos: flag(l.II_INCIDE_TOTAL_PRODUTOS, true),
		copiadaDaOrigem: true,
	};
}

/** Regra de PIS/COFINS no formato de regras/cofins.js (diferença 3: vazio = incide). */
function cofinsDaOrigem(l) {
	return {
		...regraCofins.semRegra(),
		regraId: num(l.REGRA_COFINS),
		freteNaBase: sim(l.FRETE_COFINS),
		reterValor: sim(l.RETER_VALOR),
		cstCofins: texto(l.CST_COFINS) || '99',
		cstPis: texto(l.CST_PIS) || '99',
		aliquotaCofins: num(l.ALIQ_COFINS),
		aliquotaPis: num(l.ALIQ_PIS),
		justificativaCofins: texto(l.JUST_COFINS),
		justificativaPis: texto(l.JUST_PISPASEP),
		indiceIncidenciaPis: num(l.INCIDENCIA_PIS),
		indiceIncidenciaCofins: num(l.INCIDENCIA_COFINS),
		ipiNaBasePis: maiuscula(l.INCIDENCIA_IPI_PIS) !== 'N',
		ipiNaBaseCofins: maiuscula(l.INCIDENCIA_IPI_COFINS) !== 'N',
		iiNaBasePis: maiuscula(l.INCIDENCIA_II_PIS) !== 'N',
		iiNaBaseCofins: maiuscula(l.INCIDENCIA_II_COFINS) !== 'N',
		outrasDespesasNaBasePis: maiuscula(l.INCIDENCIA_OUTRAS_PIS) !== 'N',
		outrasDespesasNaBaseCofins: maiuscula(l.INCIDENCIA_OUTRAS_COFINS) !== 'N',
		somarPisTotalNota: sim(l.SOMAR_PIS_TOTAL_NOTA_FISCAL),
		somarCofinsTotalNota: sim(l.SOMAR_COFINS_TOTAL_NOTA_FISCAL),
		subtrairIcmsStBasePis: sim(l.SUBTRAIR_ICMSST_BASE_PIS),
		subtrairIcmsStBaseCofins: sim(l.SUBTRAIR_ICMSST_BASE_COFINS),
		copiadaDaOrigem: true,
	};
}

/** Regra de FCP (NF.pas l. 22718-22737; diferença 4). Base e "somar no total" da regra de FCP pelo código. */
function fcpDaOrigem(l) {
	if (!(num(l.ALIQ_ICMS) > 0 || num(l.ALIQ_SUBST) > 0)) return { ...regraFcp.SEM_REGRA };
	const base = maiuscula(l.FCP_BASE_ALIQUOTA);
	const somar = texto(l.SOMAR_FCP_TOTAL_NOTA_FISCAL) !== '' ? sim(l.SOMAR_FCP_TOTAL_NOTA_FISCAL) : sim(l.FCP_SOMAR_TOTAL_NOTA);
	return {
		regraId: num(l.REGRA_FCP),
		aliquota: num(l.ALIQ_FCP),
		baseAliquota: base === regraFcp.BASE_ALIQUOTA.ICMSST_DIFAL ? regraFcp.BASE_ALIQUOTA.ICMSST_DIFAL : regraFcp.BASE_ALIQUOTA.ICMS,
		somarTotalNota: num(l.REGRA_FCP) > 0 ? somar : false,
		copiadaDaOrigem: true,
	};
}

/** Regra de IBS/CBS no formato de regras/ibscbs.js a partir de mvto_produtos_ibscbs (diferença 7). */
function ibsCbsDaOrigem(x) {
	if (!x) return null;
	const n = (c) => num(x[c]);
	const f = (c) => (sim(x[c]) ? 'S' : 'N');
	return {
		...regraIbsCbs.SEM_REGRA,
		regraId: n('REGRA_IBSCBS_ID'),
		situacaoTributaria: texto(x.SITUACAO_TRIBUTARIA_IBSCBS),
		regimeTributacao: maiuscula(x.REGIME_TRIBUTACAO),
		classificacaoTributariaCodigo: texto(x.CLASSIFICACAO_TRIBUTARIA_IBSCBS),
		classificacaoTributariaId: n('CLASSIFICACAO_TRIBUTARIA_ID'),
		aliquotaIbsEstadual: n('ALIQUOTA_IBS_ESTADUAL'),
		aliquotaIbsMunicipal: n('ALIQUOTA_IBS_MUNICIPAL'),
		aliquotaCbs: n('ALIQUOTA_CBS'),
		reducaoAliquotaIbsEstadual: n('REDUCAO_ALIQUOTA_IBS_ESTADUAL'),
		reducaoAliquotaIbsMunicipal: n('REDUCAO_ALIQUOTA_IBS_MUNICIPAL'),
		reducaoAliquotaCbs: n('REDUCAO_ALIQUOTA_CBS'),
		aliquotaEfetivaIbsEstadual: n('ALIQUOTA_EFETIVA_IBS_ESTADUAL'),
		aliquotaEfetivaIbsMunicipal: n('ALIQUOTA_EFETIVA_IBS_MUNICIPAL'),
		aliquotaEfetivaCbs: n('ALIQUOTA_EFETIVA_CBS'),
		diferimentoIbsEstadual: n('DIFERIMENTO_IBS_ESTADUAL'),
		diferimentoIbsMunicipal: n('DIFERIMENTO_IBS_MUNICIPAL'),
		diferimentoCbs: n('DIFERIMENTO_CBS'),
		devolucaoIbsEstadual: f('DEVOLUCAO_IBS_ESTADUAL'),
		devolucaoIbsMunicipal: f('DEVOLUCAO_IBS_MUNICIPAL'),
		devolucaoCbs: f('DEVOLUCAO_CBS'),
		situacaoTributariaRegular: texto(x.SITUACAO_TRIBUTARIA_REGULAR_ID),
		classificacaoTributariaRegularCodigo: texto(x.CLASSIFICACAO_TRIBUT_REGULAR_ID),
		aliquotaIbsEstadualRegular: n('ALIQUOTA_IBS_ESTADUAL_REGULAR'),
		aliquotaIbsMunicipalRegular: n('ALIQUOTA_IBS_MUNICIPAL_REGULAR'),
		aliquotaCbsRegular: n('ALIQUOTA_CBS_REGULAR'),
		copiadaDaOrigem: true,
	};
}

/**
 * Regras do item da devolução copiadas do item de origem (decisão 2 da etapa 1). Pura.
 * @param {object} origem resultado de normalizarOrigem
 * @returns {{ icms, ipi, fcp, cofins, ibscbs: object|null, ipiDevolvido: boolean }} `ibscbs` null = sem registro de
 *   IBS/CBS no item de origem (quem chama busca a regra). O CFOP não vem daqui (é buscado de novo).
 */
function regrasDaOrigem(origem) {
	const l = (origem && origem.linha) || {};
	return {
		icms: icmsDaOrigem(l, l.REGRA_ICMS_CTM),
		ipi: ipiDaOrigem(l),
		fcp: fcpDaOrigem(l),
		cofins: cofinsDaOrigem(l),
		ibscbs: ibsCbsDaOrigem(origem && origem.ibscbs),
		ipiDevolvido: sim(l.IPI_DEVOLVIDO),
	};
}

/**
 * Regime diferente entre origem e destino na devolução de saída (bRecalcDevolucao): o ICMS passa a ser o da regra de
 * devolução (regras/icms.buscarDevolucao) com a origem da mercadoria do item de origem; sem regra, fica o copiado
 * (diferença 6). Pura.
 * @param {object} regras resultado de regrasDaOrigem
 * @param {object} regraDevolucao resultado de regras/icms.buscarDevolucao
 * @returns {{ regras: object, semRegra: boolean }}
 */
function aplicarRegraDevolucao(regras, regraDevolucao) {
	if (!regraDevolucao || !(num(regraDevolucao.regraId) > 0)) return { regras, semRegra: true };
	const origem = regras.icms.origem || regraDevolucao.origem || '';
	const icms = { ...regraDevolucao, origem, cst: origem + (regraDevolucao.tratamento || ''), usarDesoneracao: false };
	return { regras: { ...regras, icms }, semRegra: false };
}

/**
 * Valores do item devolvido (pura): quantidade e unitário informados ou os de origem; desconto informado ou
 * proporcional à quantidade (como a devolução por percentual, l. 21507); frete, seguro e outras proporcionais só com
 * `despesasDaOrigem` (o desktop não copia as despesas do item; ver pontos para decisão).
 * @param {object} origem resultado de normalizarOrigem
 * @param {object} item item da chamada (`quantidade`, `valorUnitario`, `desconto`, `frete`, `seguro`, `outras`)
 * @param {object} [opcoes] `{ despesasDaOrigem: false }`
 * @returns {{ quantidade, valorUnitario, desconto?, frete?, seguro?, outras?, fator }} só as chaves que mudam
 */
function valoresDaDevolucao(origem, item = {}, { despesasDaOrigem = false } = {}) {
	const informado = (v) => v !== undefined && v !== null && v !== '';
	const quantidade = informado(item.quantidade) ? num(item.quantidade) : saldo(origem).saldo;
	const fator = origem.quantidade > 0 ? quantidade / origem.quantidade : 0;
	const r = {
		quantidade,
		valorUnitario: informado(item.valorUnitario) ? num(item.valorUnitario) : origem.valorUnitario,
		fator,
	};
	if (!informado(item.desconto)) r.desconto = arred(origem.desconto * fator);
	if (despesasDaOrigem) {
		for (const [chave, valor] of [['frete', origem.frete], ['seguro', origem.seguro], ['outras', origem.outras]]) {
			if (!informado(item[chave])) r[chave] = arred(valor * fator);
		}
	}
	return r;
}

/**
 * Saldo devolvível do item de origem (unidade de venda). Pura.
 * @param {object} origem resultado de normalizarOrigem
 * @param {number} [quantidade] quantidade pedida na devolução
 * @returns {{ quantidadeOrigem: number, devolvida: number, saldo: number, excede: boolean }}
 */
function saldo(origem, quantidade = null) {
	const fator = origem.fatorQtde || 1;
	const devolvida = arred(num(origem.devolvidaBase) / fator, 6);
	const saldoQtde = Math.max(0, arred(origem.quantidade - devolvida, 6));
	return {
		quantidadeOrigem: arred(origem.quantidade, 6),
		devolvida,
		saldo: saldoQtde,
		excede: quantidade !== null && quantidade !== undefined && arred(num(quantidade), 6) > saldoQtde,
	};
}

/**
 * Distribui o já devolvido de um produto (soma das outras notas de devolução, que não guardam o item de origem) entre
 * os itens de origem desse produto, na ordem dos itens: o primeiro item consome primeiro. Pura.
 * @param {object[]} itensOrigem itens normalizados da mesma nota, produto e grade (`quantidadeBase`)
 * @param {number} devolvidaBase quantidade já devolvida (unidade de estoque)
 * @returns {object[]} os mesmos itens com `devolvidaBase` preenchido
 */
function distribuirDevolvido(itensOrigem, devolvidaBase) {
	let resto = num(devolvidaBase);
	return [...itensOrigem].sort((a, b) => a.item - b.item).map((o) => {
		const parte = Math.min(o.quantidadeBase, Math.max(0, resto));
		resto -= parte;
		return Object.assign(o, { devolvidaBase: arred(parte, 7) });
	});
}

const CAMPOS_TRIBUTOS = [
	['BASE_ICMS', 'baseIcms'], ['VALOR_ICMS', 'icms'], ['VALOR_DIFER', 'icmsDiferido'], ['VALOR_REC_ICMS', 'icmsRecolhido'],
	['BASE_SUBST', 'baseIcmsSt'], ['VALOR_SUBST', 'icmsSt'], ['BASE_IPI', 'baseIpi'], ['VALOR_IPI', 'ipi'],
	['VALOR_IPI_DEVOLVIDO', 'ipiDevolvido'], ['BASE_PIS', 'basePis'], ['VALOR_PIS', 'pis'], ['BASE_COFINS', 'baseCofins'],
	['VALOR_COFINS', 'cofins'], ['BASE_FCP', 'baseFcp'], ['VALOR_FCP', 'fcp'], ['BASE_FCPST', 'baseFcpSt'], ['VALOR_FCPST', 'fcpSt'],
	['BASE_II', 'baseII'], ['VALOR_II', 'ii'],
];

/**
 * Tributos gravados no item de origem (mvto_tributos) proporcionais à quantidade devolvida, para conferência
 * (o cálculo é refeito com as alíquotas copiadas, como o desktop). Pura.
 * @param {object|null} tributos linha de mvto_tributos do item de origem
 * @param {number} fator quantidade devolvida ÷ quantidade de origem
 * @returns {object|null}
 */
function tributosProporcionais(tributos, fator) {
	if (!tributos) return null;
	const r = {};
	for (const [coluna, chave] of CAMPOS_TRIBUTOS) r[chave] = arred(num(tributos[coluna]) * num(fator));
	return r;
}

/**
 * IPI devolvido na devolução com a nota de origem (diferença 8): devolução de venda (tipo D, entrada) = sim; nos demais
 * casos, a marcação copiada do item de origem. Pura.
 * @param {object} ctx cabeçalho (transacao.tipo, transacao.entSai)
 * @param {boolean} copiado IPI_DEVOLVIDO do item de origem
 */
function ipiDevolvidoNaDevolucao(ctx, copiado) {
	const t = (ctx && ctx.transacao) || {};
	if (t.tipo === 'D' && t.entSai === 'E') return true;
	return !!copiado;
}

module.exports = {
	ipiDevolvidoNaDevolucao,
	inverterCstIpi, normalizarOrigem, regrasDaOrigem, aplicarRegraDevolucao, valoresDaDevolucao, saldo, tributosProporcionais,
	distribuirDevolvido,
	icmsDaOrigem, ipiDaOrigem, cofinsDaOrigem, fcpDaOrigem, ibsCbsDaOrigem,
};
