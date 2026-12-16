const { simulador, num, alfa, valor, linha, data6, campo } = require('./cnab400');
const bradesco = require('../../services/financeiro/cobranca_bancaria/bancos/bradesco');

// Retorno CNAB 400 do Bradesco (237), como no manual de março/2023. Ver cnab400.js.
const gerar = simulador('237', {
	header: (h, dia) => linha([
		[1, 19, '02RETORNO01COBRANCA'], [20, 26, alfa('', 7)], [27, 46, campo(h, 27, 46)], [47, 76, campo(h, 47, 76)], [77, 79, '237'], [80, 94, alfa('BRADESCO', 15)],
		[95, 100, data6(dia)], [101, 108, '01600000'], [109, 113, num(campo(h, 111, 117), 5)], [114, 379, alfa('', 266)], [380, 385, data6(dia)], [386, 394, alfa('', 9)], [395, 400, '000001'],
	], 'retorno: header'),
	detalhe: ({ o, t, pago, dataOc, dataCred, motivos, seq, h }) => {
		const carteira = campo(t.linha, 22, 24);
		const nn = bradesco.nossoNumero11(o.nossoNumero);
		const dv = bradesco.dv(nn, carteira);
		return linha([
			[1, 1, '1'], [2, 3, '02'], [4, 17, num(0, 14)], [18, 20, '000'], [21, 37, campo(t.linha, 21, 37)], [38, 62, campo(t.linha, 38, 62)], [63, 70, num(0, 8)],
			[71, 81, nn], [82, 82, dv], [83, 107, num(0, 25)], [108, 108, carteira.slice(-1)], [109, 110, o.ocorrencia], [111, 116, data6(dataOc)],
			[117, 126, alfa(t.seuNumero, 10)], [127, 146, alfa(`${num(nn, 19)}${dv}`, 20)], [147, 152, data6(t.vencimento)], [153, 165, valor(t.valor, 13)],
			[166, 168, '237'], [169, 173, campo(t.linha, 25, 29)], [174, 175, '  '], [176, 188, valor(o.tarifa, 13)], [189, 201, valor(o.custas, 13)], [202, 227, num(0, 26)],
			[228, 240, valor(o.abatimento, 13)], [241, 253, valor(o.desconto, 13)], [254, 266, valor(pago, 13)], [267, 279, valor((Number(o.juros) || 0) + (Number(o.multa) || 0), 13)],
			[280, 292, num(0, 13)], [293, 294, '  '], [295, 295, o.sinal || ' '], [296, 301, dataCred ? data6(dataCred) : '      '], [302, 304, num(o.canal, 3)], [305, 318, alfa('', 14)],
			[319, 328, motivos], [329, 368, alfa('', 40)], [369, 370, '00'], [371, 380, num(0, 10)], [381, 394, alfa('', 14)], [395, 400, seq],
		], `retorno: transação ${campo(h, 77, 79)}`);
	},
	trailer: (h, seq) => linha([[1, 1, '9'], [2, 2, '2'], [3, 4, '01'], [5, 7, '237'], [8, 394, alfa('', 387)], [395, 400, seq]], 'retorno: trailer'),
});

module.exports = { gerar };
