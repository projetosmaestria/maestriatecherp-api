const { num, arred } = require('../numero');

/*
 * FCP (Fundo de Combate à Pobreza) próprio e FCP-ST do item — como a gravação (UTributos.pas:1428-1467; levantamento
 * 03_tributos_nfe.md, seção 9; tela em 02_produtos_tela.md, seção 5.9). O FCP do destino (operação com DIFAL) é
 * calculado em difal.js sobre a base do DIFAL (decisão 6). Pura.
 *
 * Regra com base "BASE_ICMS": FCP = base do ICMS do item × alíquota.
 * Regra com base "BASE_ICMSST_DIFAL": com ST, FCP-ST = base da ST × alíquota; sem ST e sem DIFAL, FCP sobre a base do
 * ICMS × incidência do DIFAL da regra de ICMS (como o desktop).
 * Item com DIFAL: o FCP vai para o grupo do destino (vFCPUFDest) e não sai como FCP próprio (como o XML).
 *
 * Diferenças do desktop:
 * - A regra de FCP é buscada para todo item e o resultado é sempre do próprio item (D-02, D-18: o desktop herdava a
 *   regra e os valores do item anterior).
 * - Valores em 2 casas (o desktop gravava o FCP com 4); `BASE_FCP` só quando há FCP próprio (defeito 18: com ST a base
 *   ficava preenchida com valor zero e inflava o total).
 * - A base do ICMS usada é a do próprio item (no desktop, `BASE_TEMP` podia ser a base da ST com MVA).
 * - FCP-ST soma no total da nota por item, quando a regra de FCP daquele item manda (D-15; ver totais.js).
 * - Ponto 5 do fiscal (aprovado em 11/11/2026): FCP próprio (vFCP, sem ST e sem DIFAL) só na operação interna, UF de
 *   origem = UF de destino efetiva. A regra de FCP (regras_fcp) não tem a UF do emitente, então uma regra "destino RJ"
 *   valia também para a empresa de SP vendendo ao RJ; na venda interestadual a contribuinte não há FCP do remetente. O
 *   desktop calcula o que a regra manda (aviso para a equipe do desktop). O FCP-ST e o FCP do destino não mudam.
 */

/**
 * @param {object} p
 * @param {object} p.regraFcp resultado de regras/fcp.buscar
 * @param {object} p.icms resultado de icms.calcularICMS (base antes do crédito do Simples)
 * @param {object} p.st resultado de st.calcularST
 * @param {boolean} p.temDifal o item tem DIFAL (difal.aplica)
 * @param {number} [p.incidenciaDifal] incidência do DIFAL da regra de ICMS (padrão 100)
 * @param {boolean} [p.operacaoInterna] UF de origem = UF de destino efetiva (padrão true); false = sem FCP próprio
 * @returns {{ fcp: { regraId, base, aliquota, valor }, fcpSt: { base, aliquota, valor, somarTotalNota } }}
 */
function calcularFCP({ regraFcp, icms, st, temDifal = false, incidenciaDifal = 100, operacaoInterna = true }) {
	const r = regraFcp || {};
	const aliquota = num(r.aliquota);
	const res = {
		fcp: { regraId: num(r.regraId), base: 0, aliquota: 0, valor: 0 },
		fcpSt: { base: 0, aliquota: 0, valor: 0, somarTotalNota: !!r.somarTotalNota },
	};
	if (!(aliquota > 0)) return res;
	const baseSt = num(st && st.base);
	if (r.baseAliquota === 'BASE_ICMSST_DIFAL' && baseSt > 0 && num(st.valor) > 0) {
		res.fcpSt = { base: arred(baseSt), aliquota, valor: arred((baseSt * aliquota) / 100), somarTotalNota: !!r.somarTotalNota };
		return res;
	}
	if (temDifal) return res; // vai para o FCP do destino (difal.js)
	if (!operacaoInterna) return res; // ponto 5: sem FCP próprio na operação interestadual
	let base = num(icms && icms.base);
	if (r.baseAliquota === 'BASE_ICMSST_DIFAL') base = (base * num(incidenciaDifal === undefined ? 100 : incidenciaDifal)) / 100;
	if (!(base > 0)) return res;
	res.fcp = { regraId: num(r.regraId), base: arred(base), aliquota, valor: arred((base * aliquota) / 100) };
	return res;
}

/**
 * A operação é interna para o FCP próprio? UF de origem = UF de destino efetiva (consumidor final presencial sem frete
 * conta como interna). Sem uma das UFs, vale interna (como antes). Pura.
 */
function operacaoInterna(ctx) {
	const ufOrigem = String((ctx && ctx.origem && ctx.origem.uf) || '').toUpperCase();
	const ufDestino = String(ctx && ctx.ufDestinoEfetiva !== undefined ? ctx.ufDestinoEfetiva : (ctx && ctx.destino && ctx.destino.uf) || '').toUpperCase();
	if (!ufOrigem || !ufDestino) return true;
	return ufOrigem === ufDestino;
}

module.exports = { calcularFCP, operacaoInterna };
