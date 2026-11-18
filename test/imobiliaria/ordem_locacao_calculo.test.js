/*
 * Testes das contas puras do faturamento das ordens de aluguel (services/imobiliaria/ordem_locacao_calculo.js), sem banco:
 * RoundTo do Delphi (FPU x87, arredondamento bancário), rateio pela quota e taxa, valor gravado (15 dígitos) e formatado
 * (FormatFloat, 18 dígitos), documentos e histórico dos títulos, competência e o IR (CalculoImposto2026 e o anterior).
 * Os valores esperados vêm de lançamentos gravados pelo SAX desktop na base de teste.
 * Rodar: npx jest test/imobiliaria/ordem_locacao_calculo
 */
const calc = require('../../services/imobiliaria/ordem_locacao_calculo');

// Tabelas do IR de 2026 (Lei 15.270/2025): redução até 5.000,00 e parcial até 7.350,00; IRPF mensal
const TABELAS_2026 = {
	reducao: { valor: 978.62, indice: 0.133145, faixas: [{ final: 5000, deducao: 607.2 }, { final: 7350, deducao: 607.2 }] },
	irpf: {
		id: 4,
		faixas: [
			{ faixa: 1, inicial: 0, final: 2428.8, aliquota: 0, deducao: 0 },
			{ faixa: 2, inicial: 2428.81, final: 2826.65, aliquota: 7.5, deducao: 182.16 },
			{ faixa: 3, inicial: 2826.66, final: 3751.05, aliquota: 15, deducao: 394.16 },
			{ faixa: 4, inicial: 3751.06, final: 4664.68, aliquota: 22.5, deducao: 675.49 },
			{ faixa: 5, inicial: 4664.69, final: 9999999, aliquota: 27.5, deducao: 908.73 },
		],
	},
};

describe('RoundTo(-2) do Delphi 2007', () => {
	test('metade exata de centavo: a divisão por 0,01 na precisão estendida fica abaixo da metade', () => {
		expect(calc.roundTo2(617.125)).toBe(617.12);
		expect(calc.roundTo2(0.125)).toBe(0.12);
	});

	test('valor cujo Double fica acima da metade sobe', () => {
		expect(calc.roundTo2(2.345)).toBe(2.35);
	});

	test('valores comuns e negativos', () => {
		expect(calc.roundTo2(1234.5678)).toBe(1234.57);
		expect(calc.roundTo2(-1234.5678)).toBe(-1234.57);
		expect(calc.roundTo2(0)).toBe(0);
	});
});

describe('rateio pela quota e taxa de administração', () => {
	test('aluguel e desconto rateados pela quota (100% fica igual)', () => {
		expect(calc.ratear(9858.08, 100)).toBe(9858.08);
		expect(calc.ratear(5217.82, 50)).toBe(2608.91);
	});

	test('taxa = (aluguel − desconto) × quota × % taxa / 10000 (ordem 7775: 739,36)', () => {
		expect(calc.ratearTaxa(calc.x87.sub(9858.08, 2464.52), 100, 10)).toBe(739.36);
		// Sem desconto (ordem 7808): 7.478,49 × 100 × 10% = 747,85
		expect(calc.ratearTaxa(calc.x87.sub(7478.49, 0), 100, 10)).toBe(747.85);
	});

	test('aritmética exata da FPU: racional de um Double e arredondamento para 53 bits', () => {
		expect(calc.paraDouble(calc.racional(0.1))).toBe(0.1);
		expect(calc.paraDouble(calc.x87.mul(3, 0.1))).toBe(0.30000000000000004);
	});
});

describe('valor gravado e formatado', () => {
	test('gravado: 15 dígitos significativos, meio para cima (como o Zeos manda ao MySQL)', () => {
		expect(calc.dec2s(4080.345)).toBe('4080.35');
		expect(calc.dec2s(661.545)).toBe('661.55');
		expect(calc.dec2s(-12.005)).toBe('-12.01');
		expect(calc.dec2s(0)).toBe('0.00');
	});

	test('FormatFloat ###,##0.00: 18 dígitos (o Double 4080,345 é 4080,3449999…)', () => {
		expect(calc.fmt(4080.345)).toBe('4.080,34');
		expect(calc.fmt(9858.08)).toBe('9.858,08');
		expect(calc.fmt(1234567.891)).toBe('1.234.567,89');
		expect(calc.fmt(-5)).toBe('-5,00');
		expect(calc.fmt(0)).toBe('0,00');
	});

	test('FormatFloat #000 / #00', () => {
		expect(calc.pad(32, 3)).toBe('032');
		expect(calc.pad(2476, 3)).toBe('2476');
		expect(calc.pad(6, 2)).toBe('06');
	});
});

describe('documentos e histórico', () => {
	test('acentos e parte do imóvel no documento (8 primeiros caracteres, sem espaços)', () => {
		expect(calc.acentos('Ação nº 1 & cia')).toBe('Acao no. 1 E cia');
		expect(calc.imovelDocumento('ESP. PUBL. 03')).toBe('ESP.PUB');
		expect(calc.imovelDocumento('I-093')).toBe('I-093');
	});

	test('documento da parcela: IMOVEL/PROP/LOCACAO/PARCELA-ULTIMA (ordem 7775)', () => {
		expect(calc.documentoParcela('I-093', 2476, 2763, 26, 60)).toBe('I-093/2476/2763/26-60');
		expect(calc.documentoParcela('I-073', 32, 3277, 2, 12)).toBe('I-073/032/3277/02-12');
		expect(calc.documentoParcela('ESP. PUBL. 03', 1, 3082, 2, 3)).toBe('ESP.PUB/001/3082/02-03');
	});

	test('documento de extra/faturamento de loja com repasse e agrupado sem repasse', () => {
		expect(calc.documentoExtra('FT', 'L-046', 32, 2921, 6, 2026)).toBe('FTL-046/032/2921/062026');
		expect(calc.documentoSemRepasse('FT', 'L-100', 3017, 6, 2026)).toBe('FTL-100/3017/062026*');
	});

	test('mês/ano e competência (mês anterior ao da referência)', () => {
		expect(calc.mesAno('2026-06-15')).toBe('06/2026');
		expect(calc.mesAno(null)).toBe('12/1899');
		expect(calc.mesAno('0000-00-00')).toBe('12/1899');
		expect(calc.competenciaAnterior('2026-07-31')).toEqual({ ano: 2026, mes: 6 });
		expect(calc.competenciaAnterior('2026-01-31')).toEqual({ ano: 2025, mes: 12 });
	});

	test('cabeçalho do histórico do aluguel', () => {
		expect(calc.cabecalhoHistorico({ imoveis: 'I-093', referencia: '06/2026', proprietario: 'P', cnpj: '1', locatario: 'L 2' }))
			.toBe('I-093 REF: 06/2026 PROP: P 1 LOC: L 2 ');
	});
});

describe('imposto de renda', () => {
	test('IR 2026: desconto simplificado, faixa e redutor (ordens 7775 e 7808)', () => {
		expect(calc.dec2(calc.calcularImposto2026(6654.2, TABELAS_2026).valor)).toBe(661.55);
		expect(calc.calcularImposto2026(6654.2, TABELAS_2026).aliquota).toBe(27.5);
		expect(calc.dec2(calc.calcularImposto2026(6730.64, TABELAS_2026).valor)).toBe(692.75);
	});

	test('IR 2026: até 5.000,00 isento pelo redutor (sem assumir a faixa seguinte)', () => {
		const r = calc.calcularImposto2026(3506.63, TABELAS_2026);
		expect(r.valor).toBe(0);
		expect(r.faixa).toBe(0);
		expect(calc.calcularImposto2026(4139.07, TABELAS_2026).valor).toBe(0);
	});

	test('IR 2026: acima de 7.350,00 sem redutor; sem tabelas não há IR', () => {
		expect(calc.dec2(calc.calcularImposto2026(10000, TABELAS_2026).valor)).toBe(calc.dec2(((10000 - 607.2) * 27.5) / 100 - 908.73));
		expect(calc.calcularImposto2026(10000, {}).valor).toBe(0);
	});

	test('regra anterior (CalculoImposto, só a tabela do IR): usada na conferência das ordens antigas', () => {
		expect(calc.dec2(calc.calcularImpostoAnterior(3506.63, TABELAS_2026.irpf).valor)).toBe(131.83);
		expect(calc.dec2(calc.calcularImpostoAnterior(2786.67, TABELAS_2026.irpf).valor)).toBe(26.84);
		expect(calc.calcularImpostoAnterior(2000, TABELAS_2026.irpf).valor).toBe(0);
	});
});
