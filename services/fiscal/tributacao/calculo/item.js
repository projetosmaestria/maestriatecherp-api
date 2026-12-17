const { num, arred } = require('../numero');
const ipiCalc = require('./ipi');
const icmsCalc = require('./icms');
const stCalc = require('./st');
const fcpCalc = require('./fcp');
const difalCalc = require('./difal');
const pisCofinsCalc = require('./pis_cofins');
const ibsCbsCalc = require('./ibscbs');
const importacaoCalc = require('./importacao');

/** Passadas do cálculo ICMS ↔ IBS/CBS (IBS/CBS na base do ICMS); bastam 2 ou 3, o limite só evita laço sem fim. */
const LIMITE_PASSADAS = 10;

/*
 * Cálculo completo de um item de produto (pura): orquestra os módulos de cada imposto na ordem do desktop
 * (levantamento 02_produtos_tela.md, seção 2, e 03_tributos_nfe.md, seção 1):
 *   1. II e IPI  2. ICMS próprio, diferimento, recolhido  3. ICMS a subtrair e ST  4. FCP e FCP-ST  5. DIFAL e FCP do
 *   destino  6. desoneração  7. crédito do Simples  8. PIS/COFINS  9. monofásico  10. total do item  11. IBS/CBS (etapa 3:
 *   base = total − desconto − ICMS do item, decisão 5; não entra no total do item nem da nota).
 *
 * O rateio do cabeçalho (desconto, frete, seguro, outras) acontece ANTES, em rateio.js: o item já chega com a sua parte.
 * Arredondamento: cada valor final uma vez (numero.arred, meio para cima), nos pontos em que o XML grava 2 casas.
 *
 * IBS/CBS na base do ICMS (chamado 52439, Consulta 48/2026 da SEFA-PR; `opcoes.ibsCbsNaBaseIcms`, decidido em produtos.js
 * pela data de emissão ≥ 01/01/2027 e o parâmetro ibscbs_base_icms_ufs): o IBS estadual, o IBS municipal e a CBS do item
 * (valores destacados: com redução, sem o diferido e o devolvido) entram na base do ICMS próprio, do ICMS a subtrair e da
 * ST (não na pauta); DIFAL e FCP seguem a base do ICMS. A base do IBS/CBS continua total − desconto − ICMS (decisão 5).
 *
 * Diferença do desktop (ponto 17 do fiscal, 11/11/2026): o IPI devolvido (vIPIDevol) entra nas bases do ICMS, da ST e do
 * presumido como o IPI destacado entraria (a devolução repete as bases da venda de origem); o desktop só via o vIPI.
 */

/**
 * @param {object} ctx cabeçalho de contexto.montarCabecalho
 * @param {object} entrada valores do item
 * @param {number} entrada.quantidade quantidade comercial
 * @param {number} entrada.valorUnitario valor unitário
 * @param {number} [entrada.valorProdutos] vProd já calculado (senão quantidade × unitário, arredondado uma vez)
 * @param {number} [entrada.desconto] desconto do item (já com a parte do desconto do cabeçalho)
 * @param {number} [entrada.frete] @param {number} [entrada.seguro] @param {number} [entrada.outras] partes rateadas
 * @param {number} [entrada.fatorTributavel] fator da unidade tributável (monofásico; padrão 1)
 * @param {number} [entrada.icmsStUltimaEntrada] ICMS-ST unitário da última entrada, na mesma unidade da quantidade
 *   (PIS/COFINS sem a ST; UTributos multiplica pela QUANTIDADE do item)
 * @param {number} [entrada.ctmPercentual] percentual do CTM do CNAE (regra de ICMS com CTM)
 * @param {number|null} [entrada.desoneracaoInformada] parte do valor desonerado informado (CST 40/41/50)
 * @param {boolean} [entrada.ipiDevolvido] IPI devolvido (devolução, etapa 4)
 * @param {object} [entrada.ibsCbsDevolvido] tributo devolvido `{ ibsEstadual, ibsMunicipal, cbs }` (devolução, etapa 4)
 * @param {object} [entrada.despesasImportacao] `{ aduaneiras, iof, siscomex, afrmm }` do item (importação, etapa 4;
 *   aduaneiras, Siscomex e AFRMM na base do ICMS por padrão, o IOF fora; ver `opcoes.despesasImportacaoNaBaseIcms`)
 * @param {object} regras resultados já buscados: `{ icms, ipi, fcp, cofins, cfop, ibscbs? }` (regras/*.js; sem `ibscbs` =
 *   sem regra de IBS/CBS, tudo zerado)
 * @param {object} [opcoes]
 * @param {boolean} [opcoes.somarOutrasDespesasBaseIcms] cad_nf.SOMAR_OUTRAS_DESPESAS_BASE_ICMS
 * @param {boolean} [opcoes.somarIpiBaseIcmsDevolucao] cad_nf.SOMAR_IPI_BASE_ICMS_DEVOLUCAO
 * @param {'REGRA'|'FIXO'|'ZERO'} [opcoes.calculoDifal] parametros.CALCULO_DIFAL_INTERESTADUAL
 * @param {boolean} [opcoes.vendaEstadualPresencial] param_nfe.VENDA_ESTADUAL_OP_PRESENCIAL = 'S'
 * @param {string|string[]} [opcoes.ufsFcpDivisorDifal] UFs de destino com o FCP no divisor da base dupla do DIFAL
 *   (parametros_web.difal_ufs_fcp_divisor; ponto 4 do fiscal)
 * @param {string} [opcoes.origem] origem da mercadoria (padrão: a do produto da regra de ICMS)
 * @param {boolean} [opcoes.reterDesoneracao] subtrai o ICMS desonerado do total (padrão true, como o desktop)
 * @param {boolean} [opcoes.ibsCbsNaBaseIcms] IBS e CBS do item na base do ICMS, do ICMS a subtrair e da ST (ver acima)
 * @param {boolean|string[]} [opcoes.despesasImportacaoNaBaseIcms] despesas de importação na base do ICMS (padrão:
 *   aduaneiras, Siscomex e AFRMM — ponto 16 do fiscal; false = nenhuma; ver importacao.js)
 * @returns {object} valores por imposto (ver README do serviço)
 */
function calcularItem(ctx, entrada, regras, opcoes = {}) {
	const tipoDesconto = ctx.empresa && ctx.empresa.tipoDescontoTributos;
	const quantidade = num(entrada.quantidade);
	const valorUnitario = num(entrada.valorUnitario);
	const complemento = ctx.transacao && ctx.transacao.tipo === 'L';
	const valor = entrada.valorProdutos !== undefined && entrada.valorProdutos !== null
		? arred(entrada.valorProdutos)
		: arred(complemento ? valorUnitario : quantidade * valorUnitario);
	const desconto = arred(entrada.desconto);
	const frete = arred(entrada.frete);
	const seguro = arred(entrada.seguro);
	const outras = arred(entrada.outras);
	const comum = { valor, desconto, tipoDesconto };
	const rIcms = regras.icms || {};
	const rFcp = regras.fcp || {};

	// 1. II e IPI
	const ii = ipiCalc.calcularII({ importacao: !!ctx.importacao, ...comum, regraIpi: regras.ipi });
	const ipi = ipiCalc.calcularIPI({
		...comum, quantidade, frete, seguro, outras, iiParaBase: ii.paraBaseIpi, devolvido: !!entrada.ipiDevolvido, regraIpi: regras.ipi,
	});
	// IPI das bases (ICMS, ST, presumido): o destacado ou o devolvido — a devolução com vIPIDevol (ponto 17 do fiscal) mantém
	// as bases da operação de origem
	const ipiDasBases = ipi.valor + ipi.valorDevolvido;
	const ipiBaseIcms = ipiCalc.ipiNaBaseIcms({
		valorIpi: ipiDasBases, ctx, csosn: String(rIcms.tratamento || ''), somarIpiBaseIcmsDevolucao: !!opcoes.somarIpiBaseIcmsDevolucao,
	});

	// 2. Importação: impostos e despesas que entram na base do ICMS (não dependem do IBS/CBS)
	const impostosImportacao = ctx.importacao
		? { ...icmsCalc.pisCofinsImportacao({ valor, desconto, frete, seguro, outras, regraCofins: regras.cofins }), ii: ii.valor }
		: null;
	const despesasImportacao = Object.fromEntries(importacaoCalc.DESPESAS.map((k) => [k, arred((entrada.despesasImportacao || {})[k])]));
	const despesasNaBase = ctx.importacao ? importacaoCalc.despesasNaBaseIcms(despesasImportacao, opcoes.despesasImportacaoNaBaseIcms) : 0;
	// 2 a 8 e 11. ICMS próprio, ICMS a subtrair e ST, desoneração, DIFAL, FCP, crédito do Simples, PIS/COFINS e IBS/CBS
	// numa função: com o IBS/CBS na base do ICMS (a partir de 01/01/2027, opcoes.ibsCbsNaBaseIcms) a conta é circular —
	// a base do IBS/CBS desconta o ICMS (decisão 5) e a base do ICMS soma o IBS/CBS — e é refeita até o IBS/CBS parar de
	// mudar (converge em 2 ou 3 passadas: cada centavo de IBS/CBS muda o ICMS em centésimos de centavo)
	const tributos = (ibsCbsNaBase) => {
		// 2. ICMS próprio
		const icms = icmsCalc.calcularICMS({
			ctx, valor, desconto, frete, seguro, outras, ipiBase: ipiBaseIcms, regraIcms: rIcms, impostosImportacao,
			somarOutrasDespesasBaseIcms: !!opcoes.somarOutrasDespesasBaseIcms, despesasImportacao: despesasNaBase, ibsCbsNaBase,
		});

		// 3. ICMS a subtrair e ST
		const outrasIcms = opcoes.somarOutrasDespesasBaseIcms ? outras : 0;
		const subtracao = stCalc.calcularSubtracao({ valor, desconto, frete, seguro, outrasIcms, valorIpi: ipiDasBases, regraIcms: rIcms, ibsCbsNaBase });
		const st = stCalc.calcularST({
			valor, desconto, quantidade, frete, seguro, outrasIcms, valorIpi: ipiDasBases, icms, subtracao, regraIcms: rIcms,
			aliquotaFcp: rFcp.aliquota, ctmPercentual: entrada.ctmPercentual, ibsCbsNaBase,
		});

		// 6 (antes do DIFAL, que não existe no item desonerado). Desoneração só no item (decisão 7)
		icmsCalc.desonerar(icms, rIcms, entrada.desoneracaoInformada);
		const desonerado = icms.desoneracao.valor > 0;

		// 5. DIFAL e FCP do destino
		const origem = opcoes.origem !== undefined ? opcoes.origem : (rIcms.origem || '');
		const difal = desonerado
			? difalCalc.calcularDIFAL({ ctx, baseIcms: 0, regraIcms: rIcms })
			: difalCalc.calcularDIFAL({
				ctx, baseIcms: icms.base, aliquotaIcms: icms.aliquota, origem, regraIcms: rIcms, aliquotaFcp: rFcp.aliquota,
				modo: opcoes.calculoDifal, vendaEstadualPresencial: !!opcoes.vendaEstadualPresencial,
				ufsFcpNoDivisor: opcoes.ufsFcpDivisorDifal || [],
			});

		// 4. FCP e FCP-ST (base do ICMS antes do crédito do Simples, como o desktop)
		// Ponto 5 do fiscal: FCP próprio só na operação interna
		const fcps = fcpCalc.calcularFCP({
			regraFcp: rFcp, icms, st, temDifal: difal.aplica, incidenciaDifal: rIcms.incidenciaDifal, operacaoInterna: fcpCalc.operacaoInterna(ctx),
		});

		// 7. Crédito do Simples
		icmsCalc.creditoSimples(icms);

		// 8. PIS/COFINS
		const pisCofins = pisCofinsCalc.calcularPisCofins({
			valor, desconto, frete, seguro, outras, valorIcms: icms.valor, valorIpi: ipi.valor, valorII: ii.valor, iiNoValor: !!ii.incideTotal && ii.valor > 0,
			icmsStUltimaEntrada: num(entrada.icmsStUltimaEntrada) * quantidade,
			regraCofins: regras.cofins,
		});

		// 11. IBS/CBS (decisão 5: total − desconto − ICMS destacado do item)
		const ibscbs = ibsCbsCalc.calcularIbsCbs({
			base: valor - desconto - icms.valor, regra: regras.ibscbs, devolvido: entrada.ibsCbsDevolvido || {},
		});
		return { icms, subtracao, st, desonerado, difal, fcps, pisCofins, ibscbs };
	};
	const somaIbsCbs = (r) => arred(r.ibscbs.ibsEstadual.valor + r.ibscbs.ibsMunicipal.valor + r.ibscbs.cbs.valor);
	let calculo = tributos(0);
	const avisosBase = [];
	if (opcoes.ibsCbsNaBaseIcms) {
		let naBase = 0;
		for (let passada = 0; passada < LIMITE_PASSADAS; passada += 1) {
			const soma = somaIbsCbs(calculo);
			if (soma === naBase) break;
			naBase = soma;
			calculo = tributos(naBase);
		}
		if (somaIbsCbs(calculo) !== naBase) {
			avisosBase.push(`IBS/CBS na base do ICMS: o cálculo não fechou em ${LIMITE_PASSADAS} passadas (base com ${naBase.toFixed(2)}, IBS/CBS ${somaIbsCbs(calculo).toFixed(2)}); confira o item`);
		}
	}
	const { icms, subtracao, st, difal, fcps, pisCofins, ibscbs } = calculo;
	if (avisosBase.length) ibscbs.avisos = [...ibscbs.avisos, ...avisosBase];

	// 9. Monofásico
	const mono = icmsCalc.monofasico({ quantidade, fatorTributavel: entrada.fatorTributavel, regraIcms: rIcms });

	// 10. Total do item (Σ itens = total da nota; ver totais.js)
	const totalCalculado = arred(valor - desconto + frete + seguro + outras + ipi.valor + ipi.valorDevolvido + st.valor
		+ (fcps.fcpSt.somarTotalNota ? fcps.fcpSt.valor : 0) + icms.recolhimento.valor
		- (opcoes.reterDesoneracao === false ? 0 : icms.desoneracao.valor)
		+ (pisCofins.pis.somarTotalNota ? pisCofins.pis.valor : 0) + (pisCofins.cofins.somarTotalNota ? pisCofins.cofins.valor : 0));

	// Importação com "total da nota = base do ICMS" (CALCULO_IMPORTACAO_BASE_ICMS + CALCULO_IMPORTACAO_TOTAL_NF): o item vale
	// a sua base do ICMS (importacao.js)
	const totalIgualBase = !!(ctx.importacao && rIcms.importacaoBaseIcms && rIcms.importacaoTotalNfIgualBaseIcms && icms.baseCalculada > 0);
	const total = totalIgualBase ? icms.baseCalculada : totalCalculado;

	return {
		quantidade,
		valorUnitario,
		valorProdutos: valor,
		desconto,
		frete,
		seguro,
		outras,
		liquido: arred(valor - desconto),
		cfop: regras.cfop ? { regraId: num(regras.cfop.regraId), cfop: regras.cfop.cfop || '' } : { regraId: 0, cfop: '' },
		ii: { base: ii.base, aliquota: ii.aliquota, valor: ii.valor, incideTotalProdutos: ii.incideTotal },
		ipi,
		icms,
		icmsSubtracao: subtracao,
		icmsSt: st,
		fcp: fcps.fcp,
		fcpSt: fcps.fcpSt,
		difal,
		monofasico: mono,
		pis: pisCofins.pis,
		cofins: pisCofins.cofins,
		pisCofins: { regraId: pisCofins.regraId, reterValor: pisCofins.reterValor },
		ibscbs,
		importacao: {
			...despesasImportacao,
			naBaseIcms: despesasNaBase,
			totalIgualBaseIcms: totalIgualBase,
			totalCalculado,
		},
		total,
	};
}

module.exports = { calcularItem, LIMITE_PASSADAS };
