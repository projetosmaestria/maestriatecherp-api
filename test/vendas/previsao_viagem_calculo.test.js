/*
 * Testes do cálculo da previsão de viagem (services/vendas/previsao_viagem/calculo.js), sem banco, com o exemplo do
 * documento do cliente do chamado 51693 (tubos de concreto, Carreta LS e Truck).
 * Rodar: npx jest test/vendas/previsao_viagem_calculo
 */
const calc = require('../../services/vendas/previsao_viagem/calculo');

const CARRETA = 1;
const TRUCK = 2;
const VANDERLEIA = 3;
const tipos = new Map([
	[CARRETA, { tipo: CARRETA, descricao: 'CARRETA LS', valor_km: 17, ativo: true }],
	[TRUCK, { tipo: TRUCK, descricao: 'TRUCK', valor_km: 11, ativo: true }],
	[VANDERLEIA, { tipo: VANDERLEIA, descricao: 'VANDERLEIA', valor_km: 20, ativo: false }],
]);
const cap = (carreta, truck, vanderleia) => [
	{ tipo: CARRETA, quantidade: carreta }, { tipo: TRUCK, quantidade: truck }, ...(vanderleia ? [{ tipo: VANDERLEIA, quantidade: vanderleia }] : []),
];
// 40×100: 140/76 · 60×100: 78/40 · 80×100: 38/20 · 100×100: 30/16
const capacidades = new Map([[40, cap(140, 76, 200)], [60, cap(78, 40)], [80, cap(38, 20)], [100, cap(30, 16)]]);

describe('sugerir', () => {
	test('exemplo do documento: 3000 tubos 40×100 = 21,43 carretas; o restante (60 un.) cabe num truck', () => {
		const s = calc.sugerir({ produtos: [{ produto: 40, quantidade: 3000 }], capacidades, tipos, km: 110 });
		expect(s.itens[0]).toMatchObject({ tipo: CARRETA, viagens: 21.43, cheias: 21, sobra: 60 });
		const porTipo = Object.fromEntries(s.tipos.map((t) => [t.tipo, t.quantidade]));
		expect(porTipo).toEqual({ [CARRETA]: 21, [TRUCK]: 1 });
		expect(s.tipos.find((t) => t.tipo === CARRETA).valor_viagem).toBe(1870); // 110 × 17,00
		expect(s.valor_total).toBe(21 * 1870 + 1210);
	});

	test('vanderleia inativa não entra, mesmo com capacidade maior', () => {
		const s = calc.sugerir({ produtos: [{ produto: 40, quantidade: 3000 }], capacidades, tipos, km: 110 });
		expect(s.tipos.some((t) => t.tipo === VANDERLEIA)).toBe(false);
	});

	test('vários produtos: 57,41 viagens de carreta somadas; a sobra (0,41) não cabe num truck → 58 carretas', () => {
		const s = calc.sugerir({
			produtos: [{ produto: 40, quantidade: 3000 }, { produto: 60, quantidade: 1000 }, { produto: 80, quantidade: 500 }, { produto: 100, quantidade: 300 }],
			capacidades, tipos, km: 110,
		});
		expect(s.itens.map((i) => i.viagens)).toEqual([21.43, 12.82, 13.16, 10]);
		const carreta = s.tipos.find((t) => t.tipo === CARRETA);
		expect(carreta.viagens_calculadas).toBe(57.41);
		expect(s.total_viagens).toBe(58);
	});

	test('sem a opção do veículo menor, a sobra vai no mesmo tipo', () => {
		const s = calc.sugerir({ produtos: [{ produto: 40, quantidade: 3000 }], capacidades, tipos, km: 110, veiculoMenor: false });
		expect(s.tipos).toHaveLength(1);
		expect(s.tipos[0]).toMatchObject({ tipo: CARRETA, quantidade: 22, minimo: 22 });
	});

	test('veículo escolhido para o produto e produto sem capacidade cadastrada', () => {
		const s = calc.sugerir({ produtos: [{ produto: 40, quantidade: 152 }, { produto: 999, quantidade: 5 }], capacidades, tipos, km: 10, escolhas: { 40: TRUCK } });
		expect(s.itens[0]).toMatchObject({ tipo: TRUCK, viagens: 2 });
		expect(s.sem_capacidade).toEqual([expect.objectContaining({ produto: 999 })]);
	});

	test('linhas repetidas do mesmo produto são somadas', () => {
		const s = calc.sugerir({ produtos: [{ produto: 40, quantidade: 70 }, { produto: 40, quantidade: 70 }], capacidades, tipos, km: 10 });
		expect(s.itens).toHaveLength(1);
		expect(s.itens[0]).toMatchObject({ quantidade: 140, viagens: 1 });
		expect(s.total_viagens).toBe(1);
	});
});

describe('conferirViagens', () => {
	const sugestao = calc.sugerir({ produtos: [{ produto: 40, quantidade: 3000 }], capacidades, tipos, km: 110, veiculoMenor: false });
	test('só para mais e inteiro', () => {
		expect(calc.conferirViagens(sugestao, [{ tipo: CARRETA, quantidade: 23 }], tipos, 110).erros).toEqual([]);
		expect(calc.conferirViagens(sugestao, [{ tipo: CARRETA, quantidade: 21 }], tipos, 110).erros[0]).toMatch(/mínimo é 22/);
		expect(calc.conferirViagens(sugestao, [{ tipo: CARRETA, quantidade: 22.5 }], tipos, 110).erros[0]).toMatch(/inteiro/);
	});
	test('tipo a mais entra; inativo não', () => {
		const r = calc.conferirViagens(sugestao, [{ tipo: TRUCK, quantidade: 1 }], tipos, 110);
		expect(r.viagens.map((v) => [v.tipo, v.quantidade])).toEqual([[CARRETA, 22], [TRUCK, 1]]);
		expect(calc.conferirViagens(sugestao, [{ tipo: VANDERLEIA, quantidade: 1 }], tipos, 110).erros[0]).toMatch(/inativo/);
	});
});

describe('ratear', () => {
	test('proporcional ao bruto; o último leva a diferença', () => {
		const unit = calc.ratear([{ quantidade: 10, bruto: 300 }, { quantidade: 5, bruto: 100 }], 100);
		expect(unit).toEqual([7.5, 5]);
	});
	test('diferença de arredondamento no último item', () => {
		const itens = [{ quantidade: 3, bruto: 100 }, { quantidade: 3, bruto: 100 }, { quantidade: 3, bruto: 100 }];
		const unit = calc.ratear(itens, 100);
		const total = unit.reduce((s, u, i) => s + u * itens[i].quantidade, 0);
		expect(Math.round(total * 100) / 100).toBe(100);
	});
});

describe('gerarParcelas', () => {
	test('intervalo em dias', () => {
		expect(calc.gerarParcelas({ total: 100, base: '2026-12-18', quantidade: 3, dias_primeira: 30, formato: 'INTERVALO_PARCELAS', dia_intervalo: 30, tipo_recebimento: 2 }))
			.toEqual([
				{ parcela: 1, vencimento: '2027-01-17', valor: 33.33, tipo_recebimento: 2 },
				{ parcela: 2, vencimento: '2027-02-16', valor: 33.33, tipo_recebimento: 2 },
				{ parcela: 3, vencimento: '2027-03-18', valor: 33.34, tipo_recebimento: 2 },
			]);
	});
	test('dia de vencimento: dia 10 com a data base já passada começa no mês seguinte; dia 31 vira o último do mês', () => {
		expect(calc.gerarParcelas({ total: 50, base: '2026-12-18', quantidade: 2, formato: 'DIA_VENCIMENTO', dia_intervalo: 10 }).map((p) => p.vencimento))
			.toEqual(['2027-01-10', '2027-02-10']);
		expect(calc.gerarParcelas({ total: 50, base: '2027-01-05', quantidade: 2, formato: 'DIA_VENCIMENTO', dia_intervalo: 31 }).map((p) => p.vencimento))
			.toEqual(['2027-01-31', '2027-02-28']);
	});
});
