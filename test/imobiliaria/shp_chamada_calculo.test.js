/*
 * Shopping > Ordens de chamada de capital, o cálculo: coeficiente, quota dos proprietários, diferença de centavos, pendências,
 * agrupamento dos títulos, documento e histórico.
 * Rodar: npx jest test/imobiliaria/shp_chamada_calculo
 */
const calc = require('../../services/imobiliaria/shp_chamada_calculo');

const socio = (codigo, quota = 100, extra = {}) => ({ codigo, nome: `Dono ${codigo}`, quota, cliente: codigo * 10, agrupar: false, falta: [], ...extra });
const box = (n, coeficiente, ...socios) => ({ box: n, nome: `B-${n}`, coeficiente, socios });
const previa = (valor, boxes, clienteDiferenca = 0) => calc.calcularPrevia({ valor, boxes, clienteDiferenca });

describe('rateio', () => {
	test('divide pelo coeficiente e pela quota; o último proprietário fecha o box', () => {
		const r = previa(1000.01, [box(1, 0.5, socio(1)), box(2, 0.5, socio(2, 33.33), socio(3, 66.67))]);
		expect(r.linhas.map((l) => [l.box, l.cliente, l.calculado])).toEqual([[1, 10, 500.01], [2, 20, 166.65], [2, 30, 333.36]]);
		expect([r.soma_coeficientes, r.diferenca, r.pendencias.length]).toEqual([1, -0.01, 0]);
	});

	test('a diferença vai para o cliente dos parâmetros quando ele está na ordem', () => {
		const boxes = [box(1, 0.33333, socio(1)), box(2, 0.33333, socio(2)), box(3, 0.33334, socio(3))];
		expect(previa(100, boxes)).toMatchObject({ diferenca: 0.01, total_calculado: 99.99 });
		expect(previa(100, boxes, 99)).toMatchObject({ diferenca: 0.01, ajuste: 0 });
		const r = previa(100, boxes, 20);
		expect(r).toMatchObject({ diferenca: 0, ajuste: 0.01, total_calculado: 100 });
		expect(r.linhas.map((l) => l.calculado)).toEqual([33.33, 33.34, 33.33]);
		expect(r.avisos).toEqual([expect.objectContaining({ tipo: 'ajuste', box: 2 })]);
	});

	test('coeficientes que não somam 1 são pendência, e a diferença não vai para ninguém', () => {
		const r = previa(1000, [box(1, 0.6, socio(1)), box(2, 0.3999999, socio(2))], 10);
		expect(r.pendencias).toEqual([{ tipo: 'coeficiente', soma: 0.9999999 }]);
		expect(r.ajuste).toBe(0);
		expect(calc.somaCoeficientes([{ coeficiente: 0.1 }, { coeficiente: 0.2 }, { coeficiente: 0.7 }])).toBe(1);
	});

	test('quotas abaixo de 100% só avisam; acima, com o último negativo, são pendência', () => {
		let r = previa(1000, [box(1, 1, socio(1, 50), socio(2, 40))]);
		expect(r.linhas.map((l) => l.calculado)).toEqual([500, 500]);
		expect([r.pendencias, r.avisos]).toEqual([[], [{ tipo: 'quota', box: 1, nome: 'B-1', soma: 90 }]]);
		r = previa(1000, [box(1, 1, socio(1, 80), socio(2, 40), socio(3, 30))]);
		expect(r.pendencias).toEqual([expect.objectContaining({ tipo: 'quota_acima', soma: 150 })]);
	});

	test('box sem dono e proprietário sem cliente ou endereço: todos listados, cada proprietário uma vez', () => {
		const r = previa(1000, [box(1, 0.25), box(2, 0.25, socio(2, 100, { cliente: 0 })), box(3, 0.25, socio(2, 100, { cliente: 0 })), box(4, 0.25, socio(4, 100, { falta: ['número'] }))]);
		expect(r.pendencias.map((p) => p.tipo)).toEqual(['sem_dono', 'sem_cliente', 'endereco']);
		expect(r.diferenca).toBe(0);
	});

	test('box sem coeficiente fica fora', () => {
		expect(previa(100, [box(1, 1, socio(1)), box(2, 0)]).linhas).toHaveLength(1);
	});
});

describe('títulos', () => {
	const { linhas } = previa(1000, [box(1, 0.2, socio(2, 100, { agrupar: true })), box(2, 0.3, socio(1)), box(3, 0.1, socio(2, 100, { agrupar: true })), box(4, 0.4, socio(1))]);

	test('um por proprietário que agrupa (box 0) e um por box dos demais', () => {
		expect(calc.montarTitulos(linhas).map((t) => [t.proprietario, t.box, t.boxes, t.valor])).toEqual([[1, 2, [2], 300], [1, 4, [4], 400], [2, 0, [1, 3], 300]]);
	});

	test('documento no formato do desktop, com sufixo só quando repete', () => {
		const usados = new Set();
		expect(calc.documento({ ordem: 7, cliente: 35, box: 12 }, usados)).toBe('CAP007/0035/0012');
		expect(calc.documento({ ordem: 7, cliente: 35, box: 0 }, usados)).toBe('CAP007/0035');
		expect(calc.documento({ ordem: 7, cliente: 35, box: 0 }, usados)).toBe('CAP007/0035-2');
	});

	test('histórico traz os boxes com o valor', () => {
		const [, , agrupado] = calc.montarTitulos(linhas);
		const texto = calc.historico({ ordem: 7, descricao: 'Fachada', agrupado: true, linhas: agrupado.linhas });
		expect(texto).toMatch(/^Chamada Capital 007-Fachada/);
		expect(texto).toMatch(/B-1 \(R\$200,00\)\s+B-3 \(R\$100,00\)$/);
	});

	test('a assinatura não depende da ordem e muda com valor ou cliente', () => {
		expect(calc.assinatura([...linhas].reverse())).toBe(calc.assinatura(linhas));
		expect(calc.assinatura(linhas.map((l, i) => (i ? l : { ...l, cliente: 1 })))).not.toBe(calc.assinatura(linhas));
	});
});
