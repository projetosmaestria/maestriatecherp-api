// CRM e BI > Configurações > Status de oportunidades: conversão da cor gravada pelo desktop (TColor 0x00BBGGRR) para
// o #rrggbb da tela e de volta (as cores não podem trocar de canal).
const { corHex, hexCor } = require('../../controllers/crm/status_oportunidade');

describe('cor do status de oportunidade', () => {
	test('TColor do Delphi vira #rrggbb', () => {
		expect(corHex(255)).toBe('#ff0000'); // clRed
		expect(corHex(0xFF0000)).toBe('#0000ff'); // clBlue
		expect(corHex(0)).toBe('#000000');
		expect(corHex(null)).toBe('#000000');
	});

	test('#rrggbb volta para o mesmo TColor', () => {
		for (const hex of ['#27ae60', '#c0392b', '#2e86de', '#ffffff']) expect(corHex(hexCor(hex))).toBe(hex);
		expect(hexCor('ff0000')).toBe(255);
	});

	test('cor inválida é recusada', () => {
		expect(hexCor('')).toBeNull();
		expect(hexCor('#12345')).toBeNull();
		expect(hexCor('azul')).toBeNull();
	});
});
