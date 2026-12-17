const { CRLF, num, alfa, valor, linha, data6, dataInvertida, campo } = require('../../services/financeiro/cobranca_bancaria/cnab400');

/*
 * Simulador dos retornos CNAB 400 (Bradesco e Sicredi) para o demo e os testes: a partir de uma remessa gerada pelo SAX
 * Web, devolve o RETORNO que o banco mandaria, nas posições do manual de cada um (docs/manuais/bancos/<banco>).
 *
 *   gerar({ remessa, data, ocorrencias }) → texto (CRLF)
 *     ocorrencias: [{ nossoNumero (número do motor), ocorrencia ('02','03','06','09','28'...), motivos (['48']), valorPago, juros, multa,
 *                     desconto, tarifa, custas, data, dataCredito, canal (Bradesco: '035'; Sicredi: 'COMPE'), sinal ('A'|'D') }]
 *     Sem ocorrências: '02' para cada entrada da remessa. Título fora da remessa: informe também valorTitulo, vencimento e seuNumero.
 */

const iso = (d) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d || '').slice(0, 10));
const isoDe6 = (t) => `20${t.slice(4)}-${t.slice(2, 4)}-${t.slice(0, 2)}`;

/** Posições do nosso número (sem DV) na remessa de cada banco. */
const POSICAO_NN = { 237: [71, 81], 748: [48, 55] };

/** Títulos da remessa (registro 1) por nosso número: { movimento, nossoNumero, seuNumero, vencimento, valor, linha }. */
function titulosDaRemessa(ls, banco) {
	const mapa = new Map();
	for (const l of ls.filter((x) => x.charAt(0) === '1')) {
		const nn = Number(campo(l, ...POSICAO_NN[banco]));
		mapa.set(nn, { movimento: campo(l, 109, 110), nossoNumero: nn, seuNumero: campo(l, 111, 120).trim(), vencimento: isoDe6(campo(l, 121, 126)), valor: Number(campo(l, 127, 139)) / 100, linha: l });
	}
	return mapa;
}

function simulador(banco, { header, detalhe, trailer }) {
	return function gerar({ remessa, data = new Date(), ocorrencias = [] } = {}) {
		const ls = String(remessa || '').split(/\r?\n/).filter(Boolean);
		const h = ls[0] || '';
		if (!/^01REMESSA/.test(h) || campo(h, 77, 79) !== banco) throw new Error(`Remessa CNAB 400 do banco ${banco} não encontrada.`);
		const titulos = titulosDaRemessa(ls, banco);
		const lista = ocorrencias.length ? ocorrencias : [...titulos.values()].filter((t) => t.movimento === '01').map((t) => ({ nossoNumero: t.nossoNumero, ocorrencia: '02' }));
		const saida = [header(h, iso(data))];
		for (const o of lista) {
			const t = titulos.get(Number(o.nossoNumero)) || { seuNumero: o.seuNumero || '', vencimento: o.vencimento, valor: Number(o.valorTitulo) || 0, linha: ls[1] };
			const liquidacao = ['06', '15', '17'].includes(o.ocorrencia);
			const pago = o.valorPago !== undefined ? Number(o.valorPago) : liquidacao ? t.valor + (Number(o.juros) || 0) + (Number(o.multa) || 0) - (Number(o.desconto) || 0) : 0;
			const dataOc = iso(o.data || data);
			saida.push(detalhe({ h, o, t, pago, dataOc, dataCred: liquidacao ? iso(o.dataCredito || dataOc) : '', motivos: alfa((o.motivos || []).map((m) => String(m).padStart(2, '0')).join('').padEnd(10, '0'), 10), seq: num(saida.length + 1, 6) }));
		}
		saida.push(trailer(h, num(saida.length + 1, 6)));
		return saida.join(CRLF) + CRLF;
	};
}

module.exports = { simulador, titulosDaRemessa, num, alfa, valor, linha, data6, dataInvertida, campo };
