const { num, arred } = require('../numero');
const codigos = require('../codigos');

/*
 * DIFAL do item (ICMSUFDest da NF-e) — exatamente a decisão 6 (levantamento 02_produtos_tela.md, seção 5.6). Pura.
 *
 * Quando: consumidor final, destinatário não contribuinte, UF de destino diferente da UF do emitente e diferente de
 * EX, base de ICMS do item > 0 e regra de ICMS com "calcular DIFAL". A UF de destino é a efetiva (consumidor final
 * presencial sem frete = operação interna, ctx.ufDestinoEfetiva), e não há DIFAL na venda presencial com o parâmetro
 * "venda estadual na operação presencial" (param_nfe.VENDA_ESTADUAL_OP_PRESENCIAL), como o XML.
 *
 *   pInt   = alíquota do DIFAL da regra × incidência do DIFAL ÷ 100
 *   pInter = 4 nas origens 1, 2, 3 e 8 (só pela origem, sem a tabela camex); senão a alíquota do ICMS do item
 *   única: vBCUFDest = B;                                bruto = B × (pInt − pInter) ÷ 100
 *   dupla (LC 190/2022): vBCUFDest = (B − B × pInter) ÷ (1 − pInt)   (sem FCP no divisor)
 *                        bruto = vBCUFDest × pInt − B × pInter
 *   vICMSUFDest = max(0, bruto) arredondado UMA vez; 100 % para o destino (vICMSUFRemet = 0, pICMSInterPart = 100)
 *   FCP do destino: vBCFCPUFDest = vBCUFDest; pFCPUFDest = alíquota da regra de FCP; vFCPUFDest = base × alíquota
 *   Parâmetro CALCULO_DIFAL_INTERESTADUAL: ZERO = base e alíquotas informadas, valor 0; REGRA e FIXO iguais.
 *
 * Diferenças do desktop (D-07, D-08, D-16, D-22): a tela calculava sem conferir consumidor/contribuinte/UF, na dupla
 * sem a incidência, podia gravar DIFAL negativo e usava Currency (4 casas) em cada passo; o XML aplicava os 4 % quando
 * o NCM ESTAVA na Camex e às origens 6 e 7; o FCP do DIFAL reduzia a base de novo pela incidência; no modo ZERO o
 * desktop zerava também a alíquota interna (aqui ela é informada).
 * Pendências registradas (não bloqueiam): FCP do destino também zero no modo ZERO? (aqui: calculado normalmente).
 */

const MODOS = ['REGRA', 'FIXO', 'ZERO'];

/** O item tem DIFAL? Pura. */
function aplica({ ctx, baseIcms, regraIcms, vendaEstadualPresencial = false }) {
	if (!regraIcms || !regraIcms.calcularDifal) return false;
	if (!(num(baseIcms) > 0)) return false;
	if (ctx.consumidorFinal !== 'S') return false;
	if (String((ctx.destino && ctx.destino.contribuinte) || '').toUpperCase() !== 'N') return false;
	const ufOrigem = String((ctx.origem && ctx.origem.uf) || '').toUpperCase();
	const ufDestino = String(ctx.ufDestinoEfetiva !== undefined ? ctx.ufDestinoEfetiva : (ctx.destino && ctx.destino.uf) || '').toUpperCase();
	if (!ufDestino || ufDestino === 'EX' || ufDestino === ufOrigem) return false;
	if (vendaEstadualPresencial && ctx.transacao && ctx.transacao.entSai === 'S' && Number(ctx.presenca) === 1) return false;
	return true;
}

/** Alíquota interestadual do DIFAL: 4 % pela origem (1, 2, 3, 8), senão a do ICMS do item. */
function aliquotaInterestadual(origem, aliquotaIcms) {
	return codigos.origemQuatroPorCento(origem) ? 4 : num(aliquotaIcms);
}

/**
 * DIFAL e FCP do destino do item.
 * @param {object} p
 * @param {object} p.ctx cabeçalho
 * @param {number} p.baseIcms base do ICMS do item (vBC)
 * @param {number} p.aliquotaIcms alíquota do ICMS do item
 * @param {string} p.origem origem da mercadoria (cad_prod.ORIGEM)
 * @param {object} p.regraIcms resultado de regras/icms.buscar (calcularDifal, aliquotaDifal, incidenciaDifal, baseDifal)
 * @param {number} [p.aliquotaFcp] alíquota da regra de FCP do item
 * @param {'REGRA'|'FIXO'|'ZERO'} [p.modo] parametros.CALCULO_DIFAL_INTERESTADUAL
 * @param {boolean} [p.vendaEstadualPresencial] param_nfe.VENDA_ESTADUAL_OP_PRESENCIAL = 'S'
 * @returns {{ aplica, base, aliquotaInterna, aliquotaInterestadual, tipoBase, partilhaDestino, valor, valorRemetente,
 *   fcp: { base, aliquota, valor } }}
 */
function calcularDIFAL({ ctx, baseIcms, aliquotaIcms, origem, regraIcms, aliquotaFcp = 0, modo = 'REGRA', vendaEstadualPresencial = false }) {
	const vazio = {
		aplica: false, base: 0, aliquotaInterna: 0, aliquotaInterestadual: 0, tipoBase: 'UNICA', partilhaDestino: 100,
		valor: 0, valorRemetente: 0, fcp: { base: 0, aliquota: 0, valor: 0 },
	};
	if (!aplica({ ctx, baseIcms, regraIcms, vendaEstadualPresencial })) return vazio;

	const B = num(baseIcms);
	const pInt = (num(regraIcms.aliquotaDifal) * num(regraIcms.incidenciaDifal)) / 100;
	const pInter = aliquotaInterestadual(origem, aliquotaIcms);
	const dupla = regraIcms.baseDifal === 'DUPLA';

	let base;
	let bruto;
	if (dupla && pInt < 100) {
		base = (B - (B * pInter) / 100) / (1 - pInt / 100);
		bruto = (base * pInt) / 100 - (B * pInter) / 100;
	} else {
		base = B;
		bruto = (B * (pInt - pInter)) / 100;
	}
	const modoNorm = MODOS.includes(String(modo || '').toUpperCase()) ? String(modo).toUpperCase() : 'REGRA';
	const valor = modoNorm === 'ZERO' ? 0 : arred(bruto > 0 ? bruto : 0);
	const aliqFcp = num(aliquotaFcp);
	return {
		aplica: true,
		base: arred(base),
		aliquotaInterna: arred(pInt, 4),
		aliquotaInterestadual: pInter,
		tipoBase: dupla ? 'DUPLA' : 'UNICA',
		partilhaDestino: 100,
		valor,
		valorRemetente: 0,
		fcp: { base: aliqFcp > 0 ? arred(base) : 0, aliquota: aliqFcp, valor: aliqFcp > 0 ? arred((base * aliqFcp) / 100) : 0 },
	};
}

module.exports = { calcularDIFAL, aplica, aliquotaInterestadual, MODOS };
