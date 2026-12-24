const { num, arred, imposto, naoNegativo, somar } = require('../numero');
const rateio = require('./rateio');
const ibsCbsCalc = require('./ibscbs');

/*
 * Serviços: ISS, PIS/COFINS/CSLL, contribuição previdenciária, IBS/CBS por linha e retenções da nota (IRRF, INSS, CSLL,
 * ISS, PIS/COFINS) — como a tela da nota (NF.pas: RecalcTributos 7161-7231, TotalizaServ 19074-19287, TotalizaNF
 * 19289-19480) com as correções do levantamento 04_servicos_ibscbs.md (seções 2 e 3; defeitos D1-D30). Pura.
 *
 * Por linha (só as linhas consideradas: aprovadas, ou cortesia/garantia/repasse com a transação mandando custear):
 *   líquido       = total − desconto
 *   PIS/COFINS/CSLL = líquido × alíquota da regra de PIS/COFINS (família 'S') ÷ 100, com o CST da regra
 *   base do ISS   = líquido × percentual de serviço ÷ 100 (percentual > 0; é o percentual que FORMA a base)
 *                   − parte da dedução do ISS
 *   ISS           = base do ISS × alíquota da regra de ISSQN ÷ 100; retido quando a linha retém (regra ou responsável)
 *   contribuição previdenciária (CPRB) = líquido × alíquota da regra (informativa: não sai do total)
 *   IBS/CBS       = calculo/ibscbs.js com a base líquido − ISS da linha (decisão 10)
 * Na nota:
 *   IRRF = (Σ líquido) × parametros.IRRF ÷ 100, quando o prestador (origem) é do regime normal e o tomador é PJ
 *   INSS = (Σ base do INSS das linhas: líquido × percentual de serviço ÷ 100, se houver) × parametros.INSS ÷ 100
 *   PIS/COFINS/CSLL retidos = Σ das linhas com "reter valor" na regra, só se a soma ≥ o maior valor mínimo de
 *   retenção dessas regras (abaixo do mínimo, a retenção é 0 e os tributos próprios continuam)
 *
 * Decisão 8 — as caixas fazem o que dizem: cada valor é sempre calculado e gravado; a caixa só decide se ele SAI do
 * total da nota e das parcelas (`subtrair.iss`, `subtrair.inss`, `subtrair.irrf`, `subtrair.csll`). PIS/COFINS retidos
 * pela regra sempre saem (como os de produto, OS 757_2); o CSLL retido pela regra também; a caixa CSLL, sem nenhuma
 * linha com CSLL retido, subtrai o CSLL total (proposta do levantamento, a confirmar).
 *
 * Diferenças do desktop (erros corrigidos):
 * - D1/D2/D16: calcula sempre (também com frete), acumuladores começam em 0, sem estado entre chamadas.
 * - D3/D5: alíquotas, CST e valor mínimo por linha; o mínimo só zera a RETENÇÃO (o desktop zerava as alíquotas e os
 *   CST de todas as linhas ou copiava as da última linha para todas).
 * - D4: base do ISS total soma as linhas com alíquota > 0 (número; o desktop comparava texto).
 * - D6: o mesmo filtro de linhas para total, tributos e ISS.
 * - D8: dedução do ISS rateada entre as linhas com ISS, arredondada, ISS retido só das linhas retidas.
 * - D9/D18: o responsável informado (PRESTADOR/TOMADOR) prevalece sobre a regra em todo cálculo.
 * - D13/D14: IRRF calculado com a caixa marcada ou não; CSLL subtraído uma vez.
 * - D19: INSS com o percentual de serviço de cada linha (o desktop usava o da última).
 * - D27: base do IBS/CBS = líquido − ISS da linha (o desktop: bruto − bruto × alíquota do ISS, sem percentual nem
 *   dedução) — a confirmar com o fiscal.
 * - D30 / ponto 14 do fiscal (aprovado em 11/11/2026): transação sem tributos (ou caixa "Tributos" desmarcada): ISS,
 *   PIS/COFINS/CSLL e retenções = 0, mas o IBS/CBS é calculado pela regra (o grupo vai no XML de toda NF-e), com a base
 *   líquido − 0 de ISS (o desktop mantinha a alíquota do ISS na grade).
 * - D7 / ponto 10 do fiscal (aprovado em 11/11/2026): município de incidência do ISS informado na saída NÃO zera o
 *   percentual de serviço: vale o percentual do cliente no município de incidência (`cidades_cliente`). O desktop
 *   zerava (NF.pas:19212-19217); `manterComMunicipioIncidencia: false` volta ao desktop.
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim().toUpperCase();

/**
 * A linha entra no total e nos tributos? (TotalizaServ 19112): aprovada (A), ou cortesia (C) / garantia (G) / repasse
 * (D) com a transação mandando custear (transacoes.CUSTO_CORTESIA_SERV / CUSTO_GARANTIA_SERV / CUSTO_REPASSE_SERV).
 * Status vazio vale A. Pura.
 */
function linhaConsiderada(status, custeio = {}) {
	const s = texto(status).charAt(0) || 'A';
	if (s === 'A') return true;
	if (s === 'C') return !!custeio.cortesia;
	if (s === 'G') return !!custeio.garantia;
	if (s === 'D') return !!custeio.repasse;
	return false;
}

/**
 * Percentual de serviço da linha (base do ISS). Pura.
 * - Informado na linha (> 0): vale o informado.
 * - Senão, na saída: o do cadastro do cliente no município (cidades_cliente.PERC_SERVICO).
 * - Município de incidência do ISS informado na saída: vale o percentual do cliente nesse município (quem chama lê o
 *   `cadastro` pelo IBGE de incidência; ponto 10 do fiscal). `manterComMunicipioIncidencia: false` = como o desktop
 *   (NF.pas:19212-19217), que zera.
 * @param {object} p `{ informado, cadastro, saida, municipioIncidencia, manterComMunicipioIncidencia (padrão true) }`
 */
function percentualDaLinha({ informado = 0, cadastro = 0, saida = true, municipioIncidencia = 0, manterComMunicipioIncidencia = true }) {
	if (saida && num(municipioIncidencia) > 0 && !manterComMunicipioIncidencia) return 0;
	if (num(informado) > 0) return num(informado);
	return saida ? naoNegativo(cadastro) : 0;
}

/** Base do ISS antes da dedução: líquido × percentual ÷ 100 (percentual > 0) ou o líquido. Sem arredondar. Pura. */
function baseIssAntesDeducao(liquido, percentual) {
	const l = naoNegativo(liquido);
	return num(percentual) > 0 ? (l * num(percentual)) / 100 : l;
}

/**
 * Rateia a dedução do ISS da nota (cad_nf.DEDUCOES_ISS) entre as linhas com ISS (alíquota > 0), proporcional à base.
 * Diferença do desktop (D8; 03_tributos_nfe defeito 22): a tela subtraía a dedução do total com a alíquota da última
 * linha e a gravação subtraía a dedução inteira de CADA item. Pura.
 * @param {number[]} bases base do ISS de cada linha (antes da dedução)
 * @param {number[]} aliquotas alíquota do ISS de cada linha
 * @param {number} deducao valor da nota
 */
function ratearDeducao(bases, aliquotas, deducao) {
	const elegiveis = bases.map((b, i) => (num(aliquotas[i]) > 0 ? arred(b) : 0));
	if (!(num(deducao) > 0) || !elegiveis.some((b) => b > 0)) return bases.map(() => 0);
	return rateio.ratearDespesa(elegiveis, deducao);
}

/** ISS retido? Responsável informado prevalece (D9): 'T' tomador retém, 'P' prestador não; senão, a regra. Pura. */
function linhaRetemIss(regraIssqn, responsavel) {
	const r = texto(responsavel).charAt(0);
	if (r === 'T') return true;
	if (r === 'P') return false;
	return !!(regraIssqn && regraIssqn.reter);
}

/**
 * Imposto da nota do prestador (XML) no lugar do calculado, quando a diferença é só a do arredondamento da alíquota, que
 * tem 2 casas no banco. Serviço dividido ou com o valor mudado na tela volta sozinho para o cálculo. Pura.
 */
function comValorInformado(base, aliquota, informado) {
	const calculado = imposto(base, aliquota);
	if (informado === undefined || informado === null || !(num(aliquota) > 0)) return calculado;
	return Math.abs(num(informado) - calculado) <= num(base) * 0.00005 + 0.0101 ? arred(informado) : calculado;
}

/**
 * Uma linha de serviço.
 * @param {object} entrada
 * @param {number} entrada.quantidade @param {number} entrada.valorUnitario
 * @param {number} [entrada.valor] total da linha (senão quantidade × unitário, arredondado)
 * @param {number} [entrada.desconto] desconto da linha (já com a parte do desconto do cabeçalho)
 * @param {number} [entrada.percentualServico] percentual que forma a base do ISS (já resolvido: percentualDaLinha)
 * @param {number} [entrada.deducaoIss] parte da dedução do ISS (ratearDeducao)
 * @param {boolean} [entrada.considerado] a linha entra no total e nos tributos (linhaConsiderada; padrão true)
 * @param {object} regras `{ cfop, cofins, issqn, contribuicao, ibscbs }` (regras/*.js)
 * @param {object} [opcoes] `{ calculaTributos (padrão true), responsavelRetencaoIss ('P'|'T'), municipioIncidencia }`
 */
function calcularServicoItem(entrada, regras = {}, opcoes = {}) {
	const quantidade = num(entrada.quantidade);
	const valorUnitario = num(entrada.valorUnitario);
	const valor = entrada.valor !== undefined && entrada.valor !== null ? arred(entrada.valor) : arred(quantidade * valorUnitario);
	const desconto = arred(entrada.desconto);
	const liquido = arred(valor - desconto);
	const considerado = entrada.considerado !== false;
	const tributa = considerado && opcoes.calculaTributos !== false;
	// Ponto 14 do fiscal: sem tributos, o IBS/CBS da linha considerada continua pela regra
	const calculaIbsCbs = considerado;
	const rIss = (tributa && regras.issqn) || {};
	const rCofins = (tributa && regras.cofins) || {};
	const rContrib = (tributa && regras.contribuicao) || {};
	const base = tributa ? naoNegativo(liquido) : 0;
	const doXml = rCofins.valoresInformados || {};

	// PIS/COFINS/CSLL (TotalizaServ 19168-19176; UTributos 1556-1562)
	const pis = { cst: rCofins.cstPis || '99', base: arred(base), aliquota: num(rCofins.aliquotaPis), valor: comValorInformado(base, rCofins.aliquotaPis, doXml.pis) };
	const cofins = { cst: rCofins.cstCofins || '99', base: arred(base), aliquota: num(rCofins.aliquotaCofins), valor: comValorInformado(base, rCofins.aliquotaCofins, doXml.cofins) };
	const csll = { base: arred(base), aliquota: num(rCofins.aliquotaCsll), valor: comValorInformado(base, rCofins.aliquotaCsll, doXml.csll) };

	// ISS
	const percentualServico = tributa ? num(entrada.percentualServico) : 0;
	const aliquotaIss = num(rIss.aliquota);
	const deducao = tributa && aliquotaIss > 0 ? arred(entrada.deducaoIss) : 0;
	const baseIss = tributa ? arred(naoNegativo(baseIssAntesDeducao(base, percentualServico) - deducao)) : 0;
	const valorIss = comValorInformado(baseIss, aliquotaIss, rIss.valorInformado);
	const reter = tributa && linhaRetemIss(rIss, opcoes.responsavelRetencaoIss);
	const responsavel = texto(opcoes.responsavelRetencaoIss).charAt(0) || (rIss.responsavelRetencao || 'P');

	// Contribuição previdenciária sobre a receita bruta (regras_contribprev): informativa
	const contribuicao = { regraId: num(rContrib.regraId), base: arred(base), aliquota: num(rContrib.aliquota), valor: imposto(base, rContrib.aliquota) };

	// IBS/CBS: líquido − ISS da linha (decisão 10; D27); sem tributos, ISS 0 e IBS/CBS pela regra (ponto 14)
	const ibscbs = calculaIbsCbs
		? ibsCbsCalc.calcularIbsCbs({ base: naoNegativo(liquido) - valorIss, regra: regras.ibscbs })
		: ibsCbsCalc.zerado();

	return {
		quantidade,
		valorUnitario,
		valor,
		desconto,
		liquido,
		considerado,
		cfop: regras.cfop ? { regraId: num(regras.cfop.regraId), cfop: regras.cfop.cfop || '' } : { regraId: 0, cfop: '' },
		percentualServico,
		iss: {
			regraId: num(rIss.regraId),
			aliquota: aliquotaIss,
			base: baseIss,
			deducao,
			valor: valorIss,
			reter,
			retido: reter ? valorIss : 0,
			responsavelRetencao: responsavel,
			itemListaServico: num(rIss.itemListaServico),
			tributacaoMunicipioId: num(rIss.tributacaoMunicipioId),
			situacaoIssLondrina: rIss.situacaoIssLondrina || 'TP',
			municipioIbge: String(rIss.municipioIbge || ''),
			codigoServicoMunicipio: rIss.codigoServicoMunicipio || '',
			codigoBeneficioMunicipio: rIss.codigoBeneficioMunicipio || '',
		},
		pis,
		cofins,
		csll,
		pisCofins: {
			regraId: num(rCofins.regraId),
			reterValor: !!rCofins.reterValor,
			valorMinimoRetencao: num(rCofins.valorMinimoRetencao),
			totalizaEmCsll: !!rCofins.totalizaEmCsll,
		},
		contribuicaoPrevidenciaria: contribuicao,
		// base desta linha para o INSS retido da nota (D19: com o percentual da própria linha)
		inss: { base: tributa ? arred(baseIssAntesDeducao(base, percentualServico)) : 0 },
		ibscbs,
		total: liquido,
	};
}

/**
 * Totais dos serviços e retenções da nota.
 * @param {object[]} itens resultados de calcularServicoItem
 * @param {object} [opcoes]
 * @param {object} [opcoes.ctx] cabeçalho (regime da origem e pessoa do destino para o IRRF)
 * @param {boolean} [opcoes.calculaTributos] padrão true; sem tributos: IRRF/INSS = 0
 * @param {number} [opcoes.aliquotaIrrf] parametros.IRRF
 * @param {number} [opcoes.aliquotaInss] parametros.INSS
 * @param {object} [opcoes.subtrair] caixas `{ iss (padrão true), inss, irrf, csll (padrão false) }`
 */
function calcularTotaisServicos(itens, opcoes = {}) {
	const lista = (itens || []).filter((i) => i.considerado !== false);
	const soma = (fn) => somar(lista.map(fn));
	const ctx = opcoes.ctx || {};
	const tributa = opcoes.calculaTributos !== false;
	const subtrair = { iss: true, inss: false, irrf: false, csll: false, ...(opcoes.subtrair || {}) };
	const avisos = [];

	const t = {
		servicos: soma((i) => i.valor),
		desconto: soma((i) => i.desconto),
		liquido: soma((i) => i.liquido),
		baseIss: soma((i) => (i.iss.aliquota > 0 ? i.iss.base : 0)),
		deducaoIss: soma((i) => i.iss.deducao),
		iss: soma((i) => i.iss.valor),
		issRetido: soma((i) => i.iss.retido),
		basePis: soma((i) => i.pis.base),
		pis: soma((i) => i.pis.valor),
		baseCofins: soma((i) => i.cofins.base),
		cofins: soma((i) => i.cofins.valor),
		baseCsll: soma((i) => i.csll.base),
		csll: soma((i) => i.csll.valor),
		contribuicaoPrevidenciaria: soma((i) => i.contribuicaoPrevidenciaria.valor),
	};

	// IRRF (TotalizaServ 19233-19239): prestador do regime normal e tomador pessoa jurídica
	const origem = ctx.origem || {};
	const destino = ctx.destino || {};
	const aplicaIrrf = tributa && texto(origem.regime) === 'N' && texto(destino.fisicaJuridica) === 'J';
	const baseIrrf = aplicaIrrf ? t.liquido : 0;
	t.irrf = { aplica: aplicaIrrf, base: baseIrrf, aliquota: aplicaIrrf ? num(opcoes.aliquotaIrrf) : 0, valor: aplicaIrrf ? imposto(baseIrrf, opcoes.aliquotaIrrf) : 0 };
	// INSS e IRRF digitados na nota (campos do cabeçalho do desktop): valem no lugar da alíquota dos parâmetros
	const digitado = opcoes.valores || {};
	const informado = (v) => v !== undefined && v !== null;
	if (informado(digitado.irrf)) t.irrf = { aplica: true, base: t.liquido, aliquota: 0, valor: arred(num(digitado.irrf)), digitado: true };

	// INSS (TotalizaServ 19266-19272)
	const baseInss = tributa ? soma((i) => i.inss.base) : 0;
	t.inss = { base: baseInss, aliquota: tributa ? num(opcoes.aliquotaInss) : 0, valor: tributa ? imposto(baseInss, opcoes.aliquotaInss) : 0 };
	if (informado(digitado.inss)) t.inss = { base: t.liquido, aliquota: 0, valor: arred(num(digitado.inss)), digitado: true };

	// PIS/COFINS/CSLL retidos pela regra (RETER_VALOR = 'S') e valor mínimo de retenção
	const retidas = lista.filter((i) => i.pisCofins.reterValor);
	const minimo = retidas.reduce((m, i) => Math.max(m, num(i.pisCofins.valorMinimoRetencao)), 0);
	let pisRetido = somar(retidas.map((i) => i.pis.valor));
	let cofinsRetido = somar(retidas.map((i) => i.cofins.valor));
	let csllRetido = somar(retidas.map((i) => i.csll.valor));
	const totalRetido = somar([pisRetido, cofinsRetido, csllRetido]);
	const abaixoDoMinimo = totalRetido > 0 && totalRetido < minimo;
	if (abaixoDoMinimo) {
		avisos.push(`PIS/COFINS/CSLL retidos (R$ ${totalRetido.toFixed(2)}) abaixo do valor mínimo de retenção (R$ ${minimo.toFixed(2)}): não retidos`);
		pisRetido = 0;
		cofinsRetido = 0;
		csllRetido = 0;
	}

	const subtraido = {
		iss: subtrair.iss ? t.issRetido : 0,
		inss: subtrair.inss ? t.inss.valor : 0,
		irrf: subtrair.irrf ? t.irrf.valor : 0,
		csll: csllRetido > 0 ? csllRetido : (subtrair.csll ? t.csll : 0),
		pis: pisRetido,
		cofins: cofinsRetido,
	};
	t.retencoes = {
		pis: pisRetido,
		cofins: cofinsRetido,
		csll: csllRetido,
		valorMinimo: minimo,
		abaixoDoMinimo,
		subtrair,
		subtraido,
		total: somar(Object.values(subtraido)),
	};
	t.ibscbs = ibsCbsCalc.totalizar(lista.map((i) => i.ibscbs));
	t.totalNota = arred(t.liquido - t.retencoes.total);
	t.avisos = avisos;
	return t;
}

module.exports = {
	calcularServicoItem, calcularTotaisServicos, comValorInformado, linhaConsiderada, percentualDaLinha, baseIssAntesDeducao, ratearDeducao, linhaRetemIss,
};
