/*
 * Regras puras comuns às notas de saída (faturar pedido, etapa 1, e nota de saída manual, etapa 2 do faturamento de
 * saída; docs/faturamento_saida/). Sem banco: documento do título, datas, o que vai inteiro na 1ª parcela e a
 * repartição de um total em parcelas.
 *
 * Fonte no desktop: VENDAS/FuncoesVendas.pas `Faturar` (parcelas l. 2640-2720) e VENDAS/NF.pas (`GeraParcelas`
 * l. 37439, documento do título l. 33260-33445).
 */

const num = (v) => Number(v) || 0;
const arred = (v, casas = 2) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;
const pad = (n, t) => String(Math.trunc(num(n))).padStart(t, '0');

/** Documento do título como o desktop: <série>-<número com 9 dígitos>/<parcela>-<total>, ex.: FI-000000332/01-02. */
function documentoTitulo(serieNome, numero, parcela, total) {
	const s = String(serieNome || '').trim();
	return `${s ? `${s}-` : ''}${pad(numero, 9)}/${pad(parcela, 2)}-${pad(total, 2)}`.slice(0, 50);
}

/** Soma de dias numa data ISO (AAAA-MM-DD). */
function somarDias(iso, dias) {
	if (!dias) return iso;
	const d = new Date(`${iso}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + dias);
	return d.toISOString().slice(0, 10);
}

/** Dias entre duas datas ISO (b − a). */
function diasEntre(a, b) {
	const t = (x) => Date.parse(`${String(x).slice(0, 10)}T12:00:00Z`);
	if (Number.isNaN(t(a)) || Number.isNaN(t(b))) return 0;
	return Math.round((t(b) - t(a)) / 86400000);
}

/**
 * Valor que vai inteiro para a 1ª parcela, conforme Empresas > Parâmetros da empresa "Cobrança do frete"
 * (empresas.COBRANCA_FRETE, FuncoesVendas.pas l. 2651-2710): 0 frete + seguro + outras + ST + IPI + ICMS recolhido;
 * 1 nada (parcelas iguais); 2 frete; 3 outras despesas; 4 seguro; 5 ST + IPI + ICMS recolhido.
 */
function valorNaPrimeira(modo, { frete = 0, seguro = 0, outras = 0, st = 0, ipi = 0, icmsRecolhido = 0 } = {}) {
	switch (Number(modo) || 0) {
		case 1: return 0;
		case 2: return num(frete);
		case 3: return num(outras);
		case 4: return num(seguro);
		case 5: return num(st) + num(ipi) + num(icmsRecolhido);
		default: return num(frete) + num(seguro) + num(outras) + num(st) + num(ipi) + num(icmsRecolhido);
	}
}

/**
 * Reparte o total em n parcelas pela cobrança do frete: o que o parâmetro indica vai inteiro na 1ª, o resto dividido
 * igualmente e os centavos na última (como o desktop). Pura.
 */
function repartir(total, n, { cobrancaFrete = 0, extras = {} } = {}) {
	const t = arred(total);
	const q = Math.max(1, Math.trunc(num(n)));
	const primeira = Math.min(valorNaPrimeira(cobrancaFrete, extras), t);
	const base = arred((t - primeira) / q);
	const valores = Array.from({ length: q }, (_, i) => (i === 0 ? arred(base + primeira) : base));
	valores[q - 1] = arred(t - valores.slice(0, q - 1).reduce((s, v) => s + v, 0));
	return valores;
}

module.exports = { arred, documentoTitulo, somarDias, diasEntre, valorNaPrimeira, repartir };
