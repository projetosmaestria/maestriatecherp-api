const { simulador, num, alfa, valor, linha, data6, dataInvertida, campo } = require('./cnab400');
const sicredi = require('../../services/financeiro/cobranca_bancaria/bancos/sicredi');

// Retorno CNAB 400 do Sicredi (748), como no manual 3.0 de fevereiro/2026. A agência (cooperativa.posto) não vai na remessa:
// para título fora dela (boleto antigo do desktop) o dígito do nosso número vem em `dv` ou fica 0. Ver cnab400.js.
const gerar = simulador('748', {
	header: (h, dia) => linha([
		[1, 19, '02RETORNO01COBRANCA'], [20, 26, alfa('', 7)], [27, 31, campo(h, 27, 31)], [32, 45, campo(h, 32, 45)], [46, 76, alfa('', 31)], [77, 79, '748'], [80, 94, alfa('BANSICREDI', 15)],
		[95, 102, dataInvertida(dia)], [103, 110, alfa('', 8)], [111, 117, campo(h, 111, 117)], [118, 390, alfa('', 273)], [391, 394, '2.00'], [395, 400, '000001'],
	], 'retorno: header'),
	detalhe: ({ o, t, pago, dataOc, dataCred, motivos, seq }) => {
		const n8 = sicredi.nossoNumero8(o.nossoNumero);
		const daRemessa = campo(t.linha, 48, 55) === n8;
		return linha([
			[1, 1, '1'], [2, 13, alfa('', 12)], [14, 14, 'A'], [15, 19, num(0, 5)], [20, 24, num(0, 5)], [25, 25, '1'], [26, 47, alfa('', 22)],
			[48, 62, alfa(`${n8}${daRemessa ? campo(t.linha, 56, 56) : o.dv || 0}`, 15)], [63, 108, alfa('', 46)], [109, 110, o.ocorrencia], [111, 116, data6(dataOc)],
			[117, 126, alfa(t.seuNumero, 10)], [127, 146, alfa(o.canal || '', 20)], [147, 152, data6(t.vencimento)], [153, 165, valor(t.valor, 13)], [166, 174, alfa('', 9)], [175, 175, 'A'],
			[176, 188, valor(o.tarifa, 13)], [189, 201, valor(o.custas, 13)], [202, 227, num(0, 26)], [228, 240, valor(o.abatimento, 13)], [241, 253, valor(o.desconto, 13)], [254, 266, valor(pago, 13)],
			[267, 279, valor(o.juros, 13)], [280, 292, valor(o.multa, 13)], [293, 294, '  '], [295, 295, o.sinal || ' '], [296, 318, alfa('', 23)], [319, 328, motivos],
			[329, 336, dataCred ? dataInvertida(dataCred) : num(0, 8)], [337, 394, alfa('', 58)], [395, 400, seq],
		], 'retorno: detalhe');
	},
	trailer: (h, seq) => linha([[1, 1, '9'], [2, 2, '2'], [3, 5, '748'], [6, 10, campo(h, 27, 31)], [11, 394, alfa('', 384)], [395, 400, seq]], 'retorno: trailer'),
});

module.exports = { gerar };
