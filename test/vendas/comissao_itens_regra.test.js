/*
 * "Recalcular pela regra" das Comissões por item (services/vendas/comissao_itens_regra.js + comissao_itens.gravar com a
 * base): antes e depois por item, cada linha gravada recebe a do seu título (sem correspondência, dividida pela base),
 * nota fora do cálculo, item sem cálculo, limites (base nova, LIMIT_COMIS), conferência com o que a tela mostrou, a
 * gravação da base e da comissão e a regra de hoje no relatório. Casos fictícios; o motor é simulado.
 * Rodar: npx jest test/vendas/comissao_itens_regra.test.js
 */

const mockMotor = { nota: null, pedido: null, dadosNota: null };
jest.mock('../../services/vendas/comissao_calculo', () => ({
	nota: jest.fn(async () => mockMotor.nota),
	pedido: jest.fn(async () => mockMotor.pedido),
	leitor: () => ({
		regras: async () => [{ CODIGO: 7, DESCRICAO: 'Regra fictícia' }],
		parametros: async () => ({}),
		nota: async () => mockMotor.dadosNota,
		pedido: async () => null,
	}),
	calcularNota: jest.fn(() => mockMotor.nota),
	calcularPedido: jest.fn(() => ({ gravadas: [] })),
}));

const mockBanco = { ger: [], pgto: [], updates: [] };
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	return {
		...real, FIN: () => 'financeiro', PRI: () => 'principal', PUB: () => 'publico',
		consultar: jest.fn(async (sql) => {
			if (/SUM\(BASE\) AS base, SUM\(COMISSAO\) AS comissao/.test(sql)) {
				const mapa = new Map();
				for (const g of mockBanco.ger) {
					const k = `${g.nota}-${g.titulo}`;
					const x = mapa.get(k) || { nota: g.nota, titulo: g.titulo, base: 0, comissao: 0 };
					x.base += g.base; x.comissao += g.comissao; mapa.set(k, x);
				}
				return [...mapa.values()];
			}
			return [];
		}),
		executar: jest.fn(async (sql, r) => {
			mockBanco.updates.push({ sql, r });
			const m = sql.match(/UPDATE principal\.comis_ger SET (BASE = :base, )?COMISSAO = :c WHERE CODIGO = :codigo/);
			if (m) { const g = mockBanco.ger.find((x) => x.id === r.codigo); if (g) { g.comissao = r.c; if (m[1]) g.base = r.base; } return 1; }
			if (/UPDATE principal\.comis_pgto/.test(sql)) { const c = mockBanco.pgto.find((x) => x.id === r.codigo); if (c) { c.comissao = r.comissao; if (/CP\.BASE/.test(sql)) c.base = r.base; } return 1; }
			return 1;
		}),
	};
});

const regra = require('../../services/vendas/comissao_itens_regra');
const itens = require('../../services/vendas/comissao_itens');

const linhaCalc = (x) => ({ vendedor: 21, tipo: 'P', regra: 7, percentual: 2, bloqueio: null, empate: false, faixa: false, credito: false, titulo: 0, ...x });

function analise(extra = {}) {
	return {
		codigo: 1, nota: 900, vendedor: 21, titulo: 0, origem: 'faturamento', modo: 'nota', pedidos: [], editavel: true, notas: [900], sinal: 1, limitar: true,
		itens: [
			{ chave: 'P-1', tipo: 'P', tipo_texto: 'Produto', item: 1, base: 0, comissao: 0, percentual: 0, descricao: 'Item 1', linhas: [{ codigo: 101, base: 0, comissao: 0, titulo: 71 }, { codigo: 102, base: 0, comissao: 0, titulo: 72 }] },
			{ chave: 'P-2', tipo: 'P', tipo_texto: 'Produto', item: 2, base: 100, comissao: 1, percentual: 1, descricao: 'Item 2', linhas: [{ codigo: 103, base: 100, comissao: 1, titulo: 0 }] },
		],
		limites: { P: { base: 100, outros: 0, teto: 100 }, S: { base: 0, outros: 0, teto: 0 } },
		alvos: [{ codigo: 1, nota: 900, titulo: 0, base: 100, comissao: 1, paga: 0 }],
		...extra,
	};
}

beforeEach(() => {
	mockBanco.ger = [];
	mockBanco.pgto = [];
	mockBanco.updates = [];
});

describe('proposta pela regra', () => {
	test('antes e depois por item; cada linha gravada recebe a do seu título; sem correspondência, divide pela base', async () => {
		mockMotor.nota = {
			elegivel: true, motivo: null, avisos: [], dados: { regras: [{ CODIGO: 7, DESCRICAO: 'Regra fictícia' }] },
			gravadas: [
				linhaCalc({ item: 1, titulo: 71, base: 60, comissao: 1.2 }), linhaCalc({ item: 1, titulo: 72, base: 40, comissao: 0.8 }),
				linhaCalc({ item: 2, titulo: 71, base: 30, comissao: 0.6 }), linhaCalc({ item: 2, titulo: 72, base: 20, comissao: 0.4 }),
				linhaCalc({ vendedor: 22, item: 1, titulo: 71, base: 999, comissao: 99 }),
			],
		};
		const p = await regra.propor(null, analise());
		expect(p.aplicavel).toBe(true);
		expect(p.itens.map((i) => [i.chave, i.antes.comissao, i.depois.base, i.depois.comissao, i.depois.percentual, i.regra.codigo, i.mudou]))
			.toEqual([['P-1', 0, 100, 2, 2, 7, true], ['P-2', 1, 50, 1, 2, 7, true]]);
		expect(p.itens[0].regra.descricao).toBe('Regra fictícia');
		// item 1: títulos casam → exatos; item 2: linha única do título 0 não casa → sem mapa (proporcional na gravação)
		expect([...p.novos.get('P-1').linhas.entries()]).toEqual([[101, { base: 60, comissao: 1.2 }], [102, { base: 40, comissao: 0.8 }]]);
		expect(p.novos.get('P-2').linhas.size).toBe(0);
	});

	test('comissão de um título: só as linhas daquele título; item que o motor não calculou fica como está', async () => {
		mockMotor.nota = { elegivel: true, motivo: null, avisos: ['empate_de_regras'], dados: { regras: [] }, gravadas: [linhaCalc({ item: 1, titulo: 71, base: 60, comissao: 1.2, empate: true }), linhaCalc({ item: 1, titulo: 72, base: 40, comissao: 0.8 })] };
		const a = analise({ modo: 'titulo', titulo: 71, itens: [{ ...analise().itens[0], linhas: [{ codigo: 101, base: 0, comissao: 0, titulo: 71 }] }, analise().itens[1]] });
		const p = await regra.propor(null, a);
		expect(p.itens[0].depois).toEqual({ base: 60, comissao: 1.2, percentual: 2 });
		expect(p.itens[0].empate).toBe(true);
		expect(p.itens[1]).toMatchObject({ sem_calculo: true, depois: { base: 100, comissao: 1 } });
		expect(p.avisos[0].codigo).toBe('empate_de_regras');
	});

	test('nota fora do cálculo (transação sem comissão, cancelada): não se aplica, com o motivo', async () => {
		mockMotor.nota = { elegivel: false, motivo: 'transacao_sem_comissao', gravadas: [], avisos: [] };
		const p = await regra.propor(null, analise());
		expect(p).toMatchObject({ aplicavel: false, motivo: 'A transação do faturamento não permite cálculo de comissão.' });
	});

	test('limites sobre a base nova (item e LIMIT_COMIS com os outros vendedores) e conferência com o que a tela mostrou', () => {
		const prop = { itens: [
			{ chave: 'P-1', tipo: 'P', tipo_texto: 'Produto', sequencia: 1, depois: { base: 100, comissao: 101 } },
			{ chave: 'P-2', tipo: 'P', tipo_texto: 'Produto', sequencia: 2, depois: { base: 50, comissao: 1 } },
		] };
		const erros = regra.validar(analise({ limites: { P: { base: 100, outros: 60, teto: 40 }, S: {} } }), prop);
		expect(erros[0]).toMatch(/Produto 1: a comissão .* passa da base do item/);
		expect(erros[1]).toMatch(/Produtos: o total de comissão pela regra .* máximo disponível .*90,00 = base 150,00 menos 60,00/);
		expect(regra.conferirEsperado(prop, [{ chave: 'P-1', base: 100, comissao: 101 }, { chave: 'P-2', base: 50, comissao: 1 }])).toBe(true);
		expect(regra.conferirEsperado(prop, [{ chave: 'P-1', base: 100, comissao: 101 }, { chave: 'P-2', base: 50, comissao: 1.5 }])).toBe(false);
		expect(regra.conferirEsperado(prop, undefined)).toBe(false);
	});
});

describe('gravação pela regra (comissao_itens.gravar com a base)', () => {
	test('grava base e comissão de cada linha (exatas ou pela base) e a comissão a pagar pela soma', async () => {
		mockBanco.ger = [
			{ id: 101, nota: 900, titulo: 71, base: 0, comissao: 0 }, { id: 102, nota: 900, titulo: 72, base: 0, comissao: 0 },
			{ id: 103, nota: 900, titulo: 0, base: 100, comissao: 1 },
		];
		mockBanco.pgto = [{ id: 1, nota: 900, base: 100, comissao: 1 }];
		const a = analise();
		a.todosAlvos = a.alvos;
		a.mantidas = [];
		const novos = new Map([
			['P-1', { base: 100, comissao: 2, linhas: new Map([[101, { base: 60, comissao: 1.2 }], [102, { base: 40, comissao: 0.8 }]]) }],
			['P-2', { base: 50, comissao: 1, linhas: new Map() }],
		]);
		const g = await itens.gravar('T', a, novos);
		expect(mockBanco.ger.map((x) => [x.id, x.base, x.comissao])).toEqual([[101, 60, 1.2], [102, 40, 0.8], [103, 50, 1]]);
		expect(g.itens.map((m) => [m.chave, m.base_antes, m.base_depois, m.antes, m.depois])).toEqual([['P-1', 0, 100, 0, 2], ['P-2', 100, 50, 1, 1]]);
		expect(mockBanco.pgto[0]).toMatchObject({ base: 150, comissao: 3 });
	});

	test('edição manual continua gravando só a comissão', async () => {
		mockBanco.ger = [{ id: 103, nota: 900, titulo: 0, base: 100, comissao: 1 }];
		mockBanco.pgto = [{ id: 1, nota: 900, base: 100, comissao: 1 }];
		const a = analise({ itens: [analise().itens[1]] });
		a.todosAlvos = a.alvos;
		a.mantidas = [];
		await itens.gravar('T', a, new Map([['P-2', 5]]));
		expect(mockBanco.updates.find((u) => /comis_ger SET/.test(u.sql)).sql).not.toMatch(/BASE/);
		expect(mockBanco.ger[0]).toMatchObject({ base: 100, comissao: 5 });
	});
});

describe('outras comissões que a gravação pela regra muda', () => {
	const sobrePedido = () => ({
		codigo: 1, nota: 900, origem: 'pedido',
		copias: [{ pedido: 50, tipo: 'P', item: 1, nota: 900 }, { pedido: 50, tipo: 'P', item: 1, nota: 901 }, { pedido: 50, tipo: 'P', item: 2, nota: 902 }],
		alvos: [{ codigo: 1, nota: 900 }, { codigo: 2, nota: 901 }, { codigo: 3, nota: 902 }],
		planos: new Map(),
	});
	test('nada muda: nenhuma outra comissão (a frase "Também muda" não aparece)', () => {
		expect(regra.alvosAfetados(sobrePedido(), { itens: [{ chave: '50-P-1', mudou: false }, { chave: '50-P-2', mudou: false }] })).toEqual([]);
	});
	test('sobre o pedido: só as notas com a cópia do item que mudou', () => {
		expect(regra.alvosAfetados(sobrePedido(), { itens: [{ chave: '50-P-1', mudou: true }, { chave: '50-P-2', mudou: false }] })).toEqual([2]);
		expect(regra.alvosAfetados(sobrePedido(), { itens: [{ chave: '50-P-2', mudou: true }] })).toEqual([3]);
	});
	test('sobre o faturamento: as outras parcelas da nota, salvo comissão por título', () => {
		const x = { codigo: 1, nota: 900, origem: 'faturamento', alvos: [{ codigo: 1, nota: 900 }, { codigo: 4, nota: 900 }], planos: new Map([[900, { plano: 'proporcional' }]]) };
		expect(regra.alvosAfetados(x, { itens: [{ chave: 'P-1', mudou: true }] })).toEqual([4]);
		x.planos.set(900, { plano: 'titulo' });
		expect(regra.alvosAfetados(x, { itens: [{ chave: 'P-1', mudou: true }] })).toEqual([]);
	});
});

describe('regra de hoje no relatório', () => {
	test('anota a regra e o % em cada item listado (por vendedor, tipo, item e título)', async () => {
		mockMotor.dadosNota = { nota: {} };
		mockMotor.nota = { elegivel: true, gravadas: [linhaCalc({ item: 1, titulo: 71, regra: 7, percentual: 2 }), linhaCalc({ item: 1, titulo: 72, regra: 0, percentual: 0 }), linhaCalc({ tipo: 'S', item: 1, titulo: 72, regra: 0, percentual: 0 })] };
		const porComissao = new Map([[1, [{ tipo: 'Produto', sequencia: 1, pedido: null }, { tipo: 'Serviço', sequencia: 1, pedido: null }, { tipo: 'Produto', sequencia: 9, pedido: null }]]]);
		await regra.regrasParaRelatorio(null, [{ codigo: 1, nota: 900, vendedor: 21, titulo_receber: 72 }], porComissao);
		const r = porComissao.get(1).map((i) => i.regra);
		expect(r).toEqual([{ codigo: 0, descricao: null, percentual: 0 }, { codigo: 0, descricao: null, percentual: 0 }, null]);
		await regra.regrasParaRelatorio(null, [{ codigo: 1, nota: 900, vendedor: 21, titulo_receber: 71 }], porComissao);
		expect(porComissao.get(1)[0].regra).toEqual({ codigo: 7, descricao: 'Regra fictícia', percentual: 2 });
	});
});
