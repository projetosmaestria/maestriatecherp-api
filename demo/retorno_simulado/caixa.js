const { CRLF, num, alfa, valor, data8, hora6, linha, campo, linhas, tipoRegistro, segmento } = require('../../services/financeiro/cobranca_bancaria/cnab240');
const caixa = require('../../services/financeiro/cobranca_bancaria/bancos/caixa');

/*
 * Simulador do banco Caixa (104) para o demo e os testes: a partir de uma remessa CNAB 240 SIGCB gerada pelo SAX Web,
 * devolve o RETORNO que a Caixa mandaria (layout do retorno: seções 4.1 a 4.6 de
 * docs/manuais/bancos/caixa/cnab240_sigcb_cobranca.md), lido por bancos/caixa_cnab240.js (lerRetorno).
 *
 *   gerar({ remessa, data, ocorrencias }) → texto (CRLF)
 *     ocorrencias: [{ nossoNumero (15 dígitos livres), ocorrencia ('02','03','06','09','28'...), motivos ('VB48' ou ['VB','48']),
 *                     valorPago, juros, desconto, tarifa, data, dataCredito, canal ('03' agência, '10' baixa a pedido...) }]
 *     Sem ocorrências: '02' (entrada confirmada) para cada título de entrada da remessa.
 *     Título fora da remessa (boleto antigo do desktop): informe também valorTitulo, vencimento e seuNumero.
 */

const iso = (d) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d || '').slice(0, 10));
const ddmmaaaaIso = (t) => `${t.slice(4, 8)}-${t.slice(2, 4)}-${t.slice(0, 2)}`;

/** Títulos da remessa (segmento P) por nosso número: { movimento, nossoNumero, seuNumero, identificacao, vencimento, valor }. */
function titulosDaRemessa(ls) {
	const mapa = new Map();
	for (const l of ls) {
		if (tipoRegistro(l) !== '3' || segmento(l) !== 'P') continue;
		const nn = Number(campo(l, 43, 57));
		mapa.set(nn, {
			movimento: campo(l, 16, 17), nossoNumero: nn, seuNumero: campo(l, 63, 73).trim(), identificacao: campo(l, 196, 220).trim(),
			vencimento: ddmmaaaaIso(campo(l, 78, 85)), valor: Number(campo(l, 86, 100)) / 100,
		});
	}
	return mapa;
}

function gerar({ remessa, data = new Date(), ocorrencias = [] } = {}) {
	const ls = linhas(remessa);
	const ha = ls.find((l) => tipoRegistro(l) === '0');
	if (!ha || campo(ha, 1, 3) !== '104') throw new Error('Remessa da Caixa (104) não encontrada.');
	const hl = ls.find((l) => tipoRegistro(l) === '1') || '';
	const titulos = titulosDaRemessa(ls);
	const hoje = iso(data);
	const lista = ocorrencias.length ? ocorrencias
		: [...titulos.values()].filter((t) => t.movimento === '01').map((t) => ({ nossoNumero: t.nossoNumero, ocorrencia: '02' }));

	const ins = campo(ha, 18, 18);
	const doc = campo(ha, 19, 32);
	const agencia = campo(ha, 53, 57);
	const dvAg = campo(ha, 58, 58);
	const codigo = campo(ha, 59, 64);
	const nome = campo(ha, 73, 102);
	const nsaRet = Number(campo(ha, 158, 163)) || 1;
	const teste = /TESTE/.test(campo(ha, 192, 211));

	const saida = [linha([
		[1, 3, '104'], [4, 7, '0000'], [8, 8, '0'], [9, 17, alfa('', 9)], [18, 18, ins], [19, 32, doc], [33, 52, num(0, 20)],
		[53, 57, agencia], [58, 58, dvAg], [59, 64, codigo], [65, 71, num(0, 7)], [72, 72, '0'], [73, 102, nome],
		[103, 132, alfa('C ECON FEDERAL', 30)], [133, 142, alfa('', 10)], [143, 143, '2'], [144, 151, data8(hoje)], [152, 157, hora6(data instanceof Date ? data : new Date())],
		[158, 163, num(nsaRet, 6)], [164, 166, '040'], [167, 171, num(0, 5)], [172, 191, alfa('', 20)],
		[192, 211, alfa(teste ? 'RETORNO-TESTE' : 'RETORNO-PRODUCAO', 20)], [212, 215, alfa('', 4)], [216, 225, alfa('', 10)], [226, 228, '000'], [229, 240, alfa('', 12)],
	], 'retorno: header de arquivo')];
	const creditoLote = (lista.find((o) => o.dataCredito) || {}).dataCredito || '';
	saida.push(linha([
		[1, 3, '104'], [4, 7, '0001'], [8, 8, '1'], [9, 9, 'T'], [10, 11, '01'], [12, 13, '00'], [14, 16, '030'], [17, 17, ' '],
		[18, 18, ins], [19, 33, num(doc, 15)], [34, 39, num(0, 6)], [40, 53, num(0, 14)], [54, 58, agencia], [59, 59, dvAg],
		[60, 65, codigo], [66, 72, hl ? campo(hl, 66, 72) : num(0, 7)], [73, 73, '0'], [74, 103, hl ? campo(hl, 74, 103) : alfa(nome, 30)],
		[104, 183, alfa('', 80)], [184, 191, num(nsaRet, 8)], [192, 199, data8(hoje)], [200, 207, data8(creditoLote)],
		[208, 209, '00'], [210, 235, alfa('', 26)], [236, 237, '00'], [238, 240, alfa('', 3)],
	], 'retorno: header de lote'));

	let seq = 0;
	let qtd = 0;
	let total = 0;
	for (const o of lista) {
		const nn = Number(o.nossoNumero);
		const t = titulos.get(nn) || { seuNumero: o.seuNumero || '', identificacao: o.seuNumero || '', vencimento: o.vencimento, valor: Number(o.valorTitulo) || 0 };
		const oc = String(o.ocorrencia || '02').padStart(2, '0');
		const n17 = caixa.nossoNumero17(nn);
		const motivos = Array.isArray(o.motivos) ? o.motivos.join('') : String(o.motivos || (o.canal ? `${o.canal}${o.forma || ''}` : ''));
		const liquidacao = ['06', '17', '46'].includes(oc);
		const pago = liquidacao ? (o.valorPago !== undefined ? Number(o.valorPago) : t.valor + (Number(o.juros) || 0) - (Number(o.desconto) || 0)) : Number(o.valorPago) || 0;
		const tarifa = Number(o.tarifa) || 0;
		const dataOc = iso(o.data || hoje);
		const dataCred = liquidacao ? iso(o.dataCredito || dataOc) : '';
		saida.push(linha([
			[1, 3, '104'], [4, 7, '0001'], [8, 8, '3'], [9, 13, num(++seq, 5)], [14, 14, 'T'], [15, 15, ' '], [16, 17, oc],
			[18, 22, num(0, 5)], [23, 23, '0'], [24, 29, codigo], [30, 32, '000'], [33, 35, '000'], [36, 36, '0'], [37, 38, '  '],
			[39, 39, '0'], [40, 41, n17.slice(0, 2)], [42, 56, n17.slice(2)], [57, 57, String(caixa.dv(n17))], [58, 58, '1'],
			[59, 69, alfa(t.seuNumero, 11)], [70, 73, alfa('', 4)], [74, 81, data8(t.vencimento)], [82, 96, valor(t.valor, 15)],
			[97, 99, liquidacao ? '104' : '000'], [100, 104, num(0, 5)], [105, 105, '0'], [106, 130, alfa(t.identificacao, 25)], [131, 132, '09'],
			[133, 133, '0'], [134, 148, num(0, 15)], [149, 188, alfa('', 40)], [189, 198, alfa('', 10)], [199, 213, valor(tarifa, 15)],
			[214, 223, alfa(motivos, 10)], [224, 240, alfa('', 17)],
		], 'retorno: segmento T'));
		saida.push(linha([
			[1, 3, '104'], [4, 7, '0001'], [8, 8, '3'], [9, 13, num(++seq, 5)], [14, 14, 'U'], [15, 15, ' '], [16, 17, oc],
			[18, 32, valor(o.juros, 15)], [33, 47, valor(o.desconto, 15)], [48, 62, valor(o.abatimento, 15)], [63, 77, num(0, 15)],
			[78, 92, valor(pago, 15)], [93, 107, valor(liquidacao ? pago - tarifa : 0, 15)], [108, 122, num(0, 15)], [123, 137, num(0, 15)],
			[138, 145, data8(dataOc)], [146, 153, data8(dataCred)], [154, 157, '0000'], [158, 165, data8(tarifa ? dataOc : '')],
			[166, 180, num(0, 15)], [181, 210, num(0, 30)], [211, 213, '000'], [214, 233, num(0, 20)], [234, 240, alfa('', 7)],
		], 'retorno: segmento U'));
		qtd += 1;
		total += t.valor;
	}
	saida.push(linha([
		[1, 3, '104'], [4, 7, '0001'], [8, 8, '5'], [9, 17, alfa('', 9)], [18, 23, num(seq + 2, 6)], [24, 29, num(qtd, 6)], [30, 46, valor(total, 17)],
		[47, 52, num(0, 6)], [53, 69, num(0, 17)], [70, 75, num(0, 6)], [76, 92, num(0, 17)], [93, 123, alfa('', 31)], [124, 240, alfa('', 117)],
	], 'retorno: trailer de lote'));
	saida.push(linha([
		[1, 3, '104'], [4, 7, '9999'], [8, 8, '9'], [9, 17, alfa('', 9)], [18, 23, num(1, 6)], [24, 29, num(saida.length + 1, 6)], [30, 240, alfa('', 211)],
	], 'retorno: trailer de arquivo'));
	return saida.join(CRLF) + CRLF;
}

module.exports = { gerar, titulosDaRemessa };
