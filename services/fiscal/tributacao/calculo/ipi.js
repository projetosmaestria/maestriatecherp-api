const { num, arred } = require('../numero');
const { valorNaBase } = require('./desconto');

/*
 * II (básico) e IPI do item de produto — como a gravação (UTributos.pas:856-1006; levantamento 03_tributos_nfe.md,
 * seções 3 e 4; tela em 02_produtos_tela.md, seção 5.1). Funções puras.
 *
 * II: só na entrada com remetente do exterior (ctx.importacao) e TEC > 0. Frete, seguro, aduaneiras e IOF fora da base
 * (decisão 13). Reajuste do total pela TEC, aduaneiras, IOF, Siscomex e AFRMM: importacao.js (etapa 4).
 * IPI: só com CST de IPI na regra. Lei 400: IPI cheio, como a gravação e o XML (decisão 3).
 *
 * Diferenças do desktop:
 * - II arredondado em 2 casas por item (D-24; o desktop deixava para o decimal(10,2) da coluna).
 * - IPI por unidade: a base é a quantidade tributável; II (R$) e desconto (R$) não entram (defeito 16).
 * - O IPI que entra na base do ICMS e da ST é o IPI efetivo do item (0 sem CST de IPI e quando devolvido), com a mesma
 *   base do IPI do item (defeito 15); o desktop recalculava outro IPI, inclusive sem CST e no explícito sem olhar
 *   SUBTRAI_DESCONTO_BASE_IPI. A OS 691 (importação, ou Simples com CSOSN 900) soma o IPI na base do ICMS independente
 *   do regime e do consumidor final (defeito 14: no desktop o ramo do Simples nunca somava nada).
 */

/**
 * Imposto de importação do item.
 * @param {object} p
 * @param {boolean} p.importacao entrada com remetente EX (ctx.importacao)
 * @param {number} p.valor vProd do item; @param {number} p.desconto desconto do item; @param {string} p.tipoDesconto
 * @param {object} p.regraIpi resultado de regras/ipi.buscar (tec, iiIncideTotalProdutos)
 * @returns {{ base: number, aliquota: number, valor: number, incideTotal: boolean, paraBaseIpi: number }}
 */
function calcularII({ importacao, valor, desconto, tipoDesconto, regraIpi }) {
	const tec = num(regraIpi && regraIpi.tec);
	const incideTotal = !regraIpi || regraIpi.iiIncideTotalProdutos !== false;
	const zero = { base: 0, aliquota: tec, valor: 0, incideTotal, paraBaseIpi: 0 };
	if (!importacao || !(tec > 0)) return { ...zero, aliquota: importacao ? tec : 0 };
	const vii = valorNaBase('II', { valor, desconto, tipoDesconto });
	if (incideTotal) {
		// O II já está dentro do valor do item: extrai "por dentro"
		const ii = arred((vii * tec) / (tec + 100));
		if (!(ii > 0)) return zero;
		return { base: arred(vii - ii), aliquota: tec, valor: ii, incideTotal, paraBaseIpi: 0 };
	}
	const ii = arred((vii * tec) / 100);
	return { base: arred(vii), aliquota: tec, valor: ii, incideTotal, paraBaseIpi: ii };
}

/**
 * IPI do item.
 * @param {object} p
 * @param {number} p.valor vProd; @param {number} p.desconto; @param {string} p.tipoDesconto
 * @param {number} p.quantidade quantidade tributável (IPI por unidade)
 * @param {number} p.frete @param {number} p.seguro @param {number} p.outras despesas rateadas do item
 * @param {number} [p.iiParaBase] II que entra na base do IPI (calcularII().paraBaseIpi)
 * @param {boolean} [p.devolvido] IPI devolvido (mvto_produtos.IPI_DEVOLVIDO; usado na devolução, etapa 4)
 * @param {object} p.regraIpi resultado de regras/ipi.buscar
 * @returns {{ regraId, cst, tipoTributacao, base, aliquota, valor, valorDevolvido }}
 */
function calcularIPI({ valor, desconto, tipoDesconto, quantidade, frete = 0, seguro = 0, outras = 0, iiParaBase = 0, devolvido = false, regraIpi }) {
	const r = regraIpi || {};
	const cst = String(r.cst || '').trim();
	const tipoTributacao = r.tipoTributacao === 'V' ? 'V' : 'A';
	const aliquota = num(r.aliquota);
	const res = { regraId: num(r.regraId), cst, tipoTributacao, base: 0, aliquota, valor: 0, valorDevolvido: 0 };
	if (!cst) return res;

	let base;
	let ipi;
	if (tipoTributacao === 'V') {
		base = num(quantidade);
		ipi = arred(base * aliquota);
		base = arred(base, 4);
	} else {
		const despesas = r.fretePorDentro ? num(frete) + num(seguro) + num(outras) : 0;
		base = arred(despesas + valorNaBase('IPI', { valor, desconto, tipoDesconto, subtrairDescontoIpi: !!r.subtrairDescontoBase }) + num(iiParaBase));
		ipi = arred((base * aliquota) / 100);
	}
	if (devolvido) res.valorDevolvido = ipi;
	else res.valor = ipi;
	res.base = res.valor > 0 || res.valorDevolvido > 0 ? base : 0;
	return res;
}

/**
 * IPI que entra na base do ICMS próprio (UTributos.pas:978-1069, com o defeito 15 corrigido).
 * @param {object} p
 * @param {number} p.valorIpi IPI efetivo do item (calcularIPI().valor)
 * @param {object} p.ctx cabeçalho (origem.regime, consumidorFinal, transacao.tipo, importacao)
 * @param {string} p.csosn tratamento do ICMS (CST/CSOSN, sem a origem)
 * @param {boolean} [p.somarIpiBaseIcmsDevolucao] cad_nf.SOMAR_IPI_BASE_ICMS_DEVOLUCAO
 */
function ipiNaBaseIcms({ valorIpi, ctx, csosn = '', somarIpiBaseIcmsDevolucao = false }) {
	const ipi = num(valorIpi);
	if (!(ipi > 0)) return 0;
	const regime = String((ctx.origem && ctx.origem.regime) || '').toUpperCase();
	// OS 691: importação, ou Simples com CSOSN 900 — IPI na base mesmo sem consumidor final
	if (ctx.importacao || (regime === 'S' && String(csosn) === '900')) return ipi;
	if (regime !== 'N') return 0;
	const consumidor = ctx.consumidorFinal === 'S';
	const devolucao = ctx.transacao && ctx.transacao.tipo === 'D' && somarIpiBaseIcmsDevolucao;
	return consumidor || devolucao ? ipi : 0;
}

module.exports = { calcularII, calcularIPI, ipiNaBaseIcms };
