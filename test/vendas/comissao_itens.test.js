/*
 * Comissões por item do Gerenciador de comissões (services/vendas/comissao_itens.js e as rotas GET/PUT
 * /comissao_gerenciador/:id/itens): origem pela linha (faturamento × pedido), item com várias linhas dividido pela base,
 * comissão por parcela (itens do título, só da nota, de outras parcelas), devolução com sinal negativo, limites (100%,
 * base do item, LIMIT_COMIS com a comissão dos outros vendedores), propagação do item do pedido para todas as notas,
 * pagamento gerado (409), confirmação das comissões afetadas e da diferença, totais do vendedor (vend_nf/vend_orca) e
 * a ligação dos itens à nota (CHAVE_MVTO + ITEM). Sem banco: as tabelas ficam em memória.
 * Rodar: npx jest test/vendas/comissao_itens.test.js
 */

const mockBanco = { ger: [], orca: [], pgto: [], parametros: {}, execs: [], sqls: [] };
const mockIn = (v, lista) => (Array.isArray(lista) ? lista : [lista]).map(Number).includes(Number(v));
const mockPaga = (c) => !!(c.data_pgto || Number(c.comissao_paga));

function mockConsultar(sql, r = {}) {
	mockBanco.sqls.push(sql);
	const m = sql.match(/SELECT (\w+) AS v FROM principal\.parametros/);
	if (m) return [{ v: mockBanco.parametros[m[1]] }];
	if (/FOR UPDATE/.test(sql) && /^SELECT CODIGO FROM/.test(sql.trim())) return [];
	if (/FROM principal\.comis_ger CG\s+LEFT JOIN principal\.mvto_produtos/.test(sql)) {
		return mockBanco.ger.filter((g) => g.nota === r.nota && g.vend === r.vendedor)
			.map((g) => ({ codigo: g.id, pedido: g.pedido || 0, item: g.item, tipo: g.tipo, chave: g.chave || 100 + g.item, base: g.base, comissao: g.comissao, titulo: g.titulo || 0, descricao: `Item ${g.item}`, quantidade: 1, unitario: g.base, desconto: 0 }));
	}
	if (/FROM principal\.comis_gerorca G\s+LEFT JOIN/.test(sql)) {
		return mockBanco.orca.filter((g) => mockIn(g.pedido, r.pedidos) && g.vend === r.vendedor)
			.map((g) => ({ codigo: g.id, pedido: g.pedido, item: g.item, tipo: g.tipo, chave: 200 + g.item, base: g.base, comissao: g.comissao, descricao: `Item do pedido ${g.item}`, quantidade: 1, unitario: g.base, desconto: 0 }));
	}
	if (/SELECT CG\.CODIGO AS codigo, CG\.COD_NF AS nota, CG\.COD_PED AS pedido/.test(sql)) {
		return mockBanco.ger.filter((g) => mockIn(g.pedido, r.pedidos) && g.vend === r.vendedor)
			.map((g) => ({ codigo: g.id, nota: g.nota, pedido: g.pedido, item: g.item, tipo: g.tipo, base: g.base, titulo: g.titulo || 0 }));
	}
	if (/FROM principal\.comis_pgto CP/.test(sql) && /CP\.COD_NF IN \(:notas\)/.test(sql)) {
		return mockBanco.pgto.filter((c) => mockIn(c.nota, r.notas) && c.vend === r.vendedor)
			.map((c) => ({ codigo: c.id, nota: c.nota, titulo: c.titulo || 0, base: c.base, comissao: c.comissao, paga: mockPaga(c) ? 1 : 0, cartao: 0, pai: 0, numero_nf: 5000 + c.nota, serie: '1', ent_sai: c.ent_sai || 'S', parcela: c.titulo ? 1 : null }));
	}
	if (/FROM principal\.comis_gerorca G\s+WHERE G\.COD_PED IN \(:pedidos\) AND G\.VEND <> :vendedor/.test(sql)) {
		return mockBanco.orca.filter((g) => mockIn(g.pedido, r.pedidos) && g.vend !== r.vendedor).map((g) => ({ tipo: g.tipo, pedido: g.pedido, item: g.item, c: g.comissao }));
	}
	if (/FROM principal\.comis_ger CG\s+WHERE CG\.COD_NF = :nota AND CG\.VEND <> :vendedor/.test(sql)) {
		return mockBanco.ger.filter((g) => g.nota === r.nota && g.vend !== r.vendedor).map((g) => ({ tipo: g.tipo, item: g.item, titulo: g.titulo || 0, c: g.comissao }));
	}
	if (/SELECT COD_NF AS nota, IFNULL\(CONTA_RECEBER_ID, 0\) AS titulo, SUM\(BASE\)/.test(sql)) {
		const grupos = new Map();
		mockBanco.ger.filter((g) => mockIn(g.nota, r.notas) && g.vend === r.vendedor).forEach((g) => {
			const k = `${g.nota}-${g.titulo || 0}`;
			const x = grupos.get(k) || { nota: g.nota, titulo: g.titulo || 0, base: 0, comissao: 0 };
			x.base += g.base; x.comissao += g.comissao; grupos.set(k, x);
		});
		return [...grupos.values()];
	}
	return [];
}

function mockExecutar(sql, r = {}) {
	mockBanco.execs.push({ sql, r });
	let m;
	if ((m = sql.match(/UPDATE principal\.(comis_ger|comis_gerorca) SET COMISSAO = :c WHERE CODIGO = :codigo/))) {
		const lista = m[1] === 'comis_ger' ? mockBanco.ger : mockBanco.orca;
		const g = lista.find((x) => x.id === r.codigo);
		if (g) g.comissao = r.c;
		return 1;
	}
	if (/UPDATE principal\.comis_pgto CP SET/.test(sql)) {
		const c = mockBanco.pgto.find((x) => x.id === r.codigo);
		if (!c || mockPaga(c)) return 0;
		if (/CP\.BASE = :base/.test(sql)) c.base = r.base;
		c.comissao = r.comissao;
		return 1;
	}
	return 1;
}

jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	return {
		...real, FIN: () => 'financeiro', PRI: () => 'principal', PUB: () => 'publico',
		consultar: jest.fn(async (sql, r) => mockConsultar(sql, r)),
		executar: jest.fn(async (sql, r) => mockExecutar(sql, r)),
	};
});

const svc = require('../../services/vendas/comissao_itens');

const linha = (c) => ({ codigo: c.id, nota: c.nota, vendedor: c.vend, titulo_receber: c.titulo || 0, comissao: c.comissao, base_efetiva: c.base, ent_sai: c.ent_sai || 'S', paga: mockPaga(c) ? 1 : 0 });

beforeEach(() => {
	mockBanco.ger = []; mockBanco.orca = []; mockBanco.pgto = []; mockBanco.execs = []; mockBanco.sqls = [];
	mockBanco.parametros = { LIMIT_COMIS: 'S', COMISSAO_VALOR_BRUTO_ITEM: 'N' };
});

describe('proporcional', () => {
	test('divide pela base e põe o resto na última parte', () => {
		expect(svc.proporcional(10, [100, 200])).toEqual([3.33, 6.67]);
		expect(svc.proporcional(9, [0, 0, 0])).toEqual([3, 3, 3]);
		expect(svc.proporcional(1, [])).toEqual([]);
	});
});

describe('faturamento', () => {
	test('por faturamento: itens somados por linha, limites e gravação com a soma na comissão a pagar', async () => {
		// Item 1 com duas linhas (uma por título), item 2 serviço; outro vendedor (9) com 30 no produto 1
		mockBanco.ger = [
			{ id: 1, nota: 10, vend: 4, tipo: 'P', item: 1, base: 600, comissao: 18, titulo: 21 },
			{ id: 2, nota: 10, vend: 4, tipo: 'P', item: 1, base: 400, comissao: 12, titulo: 22 },
			{ id: 3, nota: 10, vend: 4, tipo: 'S', item: 1, base: 500, comissao: 25 },
			{ id: 4, nota: 10, vend: 9, tipo: 'P', item: 1, base: 1000, comissao: 30 },
		];
		mockBanco.pgto = [{ id: 50, nota: 10, vend: 4, titulo: 0, base: 1500, comissao: 55 }];
		const x = await svc.analisar(null, linha(mockBanco.pgto[0]));
		expect(x).toMatchObject({ origem: 'faturamento', modo: 'nota', editavel: true, diferenca: null });
		expect(x.itens.map((i) => [i.chave, i.base, i.comissao, i.linhas.length])).toEqual([['P-1', 1000, 30, 2], ['S-1', 500, 25, 1]]);
		expect(x.limites.P).toEqual({ base: 1000, outros: 30, teto: 970 });

		// 980 no produto passa do teto (base 1000 − 30 do outro vendedor); 101% e valor acima da base também
		expect(svc.validar(x, [{ chave: 'P-1', comissao: 980 }]).erros[0]).toMatch(/passa do máximo disponível/);
		expect(svc.validar(x, [{ chave: 'S-1', percentual: 101 }]).erros[0]).toMatch(/entre 0 e 100/);
		expect(svc.validar(x, [{ chave: 'S-1', comissao: 501 }]).erros[0]).toMatch(/não pode passar da base do item/);

		const { novos, erros } = svc.validar(x, [{ chave: 'P-1', percentual: 5 }, { chave: 'S-1', comissao: 40 }]);
		expect(erros).toEqual([]);
		const g = await svc.gravar('T', x, novos);
		// 50 dividido pela base das duas linhas (600/400); a comissão a pagar vira a soma (50 + 40)
		expect(mockBanco.ger.filter((i) => i.vend === 4).map((i) => i.comissao)).toEqual([30, 20, 40]);
		expect(mockBanco.pgto[0]).toMatchObject({ base: 1500, comissao: 90 });
		expect(g.alteradas).toEqual([50]);
		expect(mockBanco.execs.some((e) => /UPDATE principal\.vend_nf D/.test(e.sql))).toBe(true);
		expect(mockBanco.execs.some((e) => /vend_orca/.test(e.sql))).toBe(false);
	});

	test('sem LIMIT_COMIS o teto é a base dos itens', async () => {
		mockBanco.parametros.LIMIT_COMIS = 'N';
		mockBanco.ger = [{ id: 1, nota: 10, vend: 4, tipo: 'P', item: 1, base: 100, comissao: 5 }, { id: 4, nota: 10, vend: 9, tipo: 'P', item: 1, base: 100, comissao: 50 }];
		mockBanco.pgto = [{ id: 50, nota: 10, vend: 4, base: 100, comissao: 5 }];
		const x = await svc.analisar(null, linha(mockBanco.pgto[0]));
		expect(x.limites.P.teto).toBe(100);
		expect(svc.validar(x, [{ chave: 'P-1', comissao: 90 }]).erros).toEqual([]);
	});

	test('devolução: itens positivos e a comissão a pagar negativa', async () => {
		mockBanco.ger = [{ id: 1, nota: 12, vend: 4, tipo: 'P', item: 1, base: 200, comissao: 10 }];
		mockBanco.pgto = [{ id: 51, nota: 12, vend: 4, base: -200, comissao: -10, ent_sai: 'E' }];
		const x = await svc.analisar(null, linha(mockBanco.pgto[0]));
		expect(x.diferenca).toBeNull();
		const { novos } = svc.validar(x, [{ chave: 'P-1', comissao: 16 }]);
		await svc.gravar('T', x, novos);
		expect(mockBanco.ger[0].comissao).toBe(16);
		expect(mockBanco.pgto[0]).toMatchObject({ base: -200, comissao: -16 });
	});

	test('sem itens: só consulta; com pagamento gerado: não edita', async () => {
		mockBanco.pgto = [{ id: 52, nota: 13, vend: 4, base: 100, comissao: 5 }];
		expect(await svc.analisar(null, linha(mockBanco.pgto[0]))).toMatchObject({ editavel: false, motivo: expect.stringMatching(/não tem os itens/) });
		mockBanco.ger = [{ id: 1, nota: 13, vend: 4, tipo: 'P', item: 1, base: 100, comissao: 5 }];
		mockBanco.pgto[0].data_pgto = '2026-11-20';
		const x = await svc.analisar(null, linha(mockBanco.pgto[0]));
		expect(x).toMatchObject({ editavel: false, pagas: [52] });
		expect(x.motivo).toMatch(/estorne o pagamento/);
	});

	test('diferença entre a comissão e a soma dos itens', async () => {
		mockBanco.ger = [{ id: 1, nota: 14, vend: 4, tipo: 'P', item: 1, base: 100, comissao: 5 }];
		mockBanco.pgto = [{ id: 53, nota: 14, vend: 4, base: 100, comissao: 7 }];
		expect((await svc.analisar(null, linha(mockBanco.pgto[0]))).diferenca).toEqual({ comissao_atual: 7, soma_itens: 5 });
	});
});

describe('comissão por parcela', () => {
	test('itens do título: só a comissão da parcela muda, pela soma dos itens do título', async () => {
		mockBanco.ger = [
			{ id: 1, nota: 20, vend: 4, tipo: 'P', item: 1, base: 300, comissao: 9, titulo: 31 },
			{ id: 2, nota: 20, vend: 4, tipo: 'P', item: 1, base: 300, comissao: 9, titulo: 32 },
		];
		mockBanco.pgto = [{ id: 60, nota: 20, vend: 4, titulo: 31, base: 300, comissao: 9 }, { id: 61, nota: 20, vend: 4, titulo: 32, base: 300, comissao: 9 }];
		const x = await svc.analisar(null, linha(mockBanco.pgto[0]));
		expect(x).toMatchObject({ modo: 'titulo', editavel: true });
		expect(x.alvos.map((c) => c.codigo)).toEqual([60]);
		await svc.gravar('T', x, svc.validar(x, [{ chave: 'P-1', comissao: 15 }]).novos);
		expect(mockBanco.pgto.map((c) => c.comissao)).toEqual([15, 9]);
		expect(mockBanco.ger.map((g) => g.comissao)).toEqual([15, 9]);
	});

	test('itens só da nota: as parcelas recebem o novo total pela base de cada uma', async () => {
		mockBanco.ger = [{ id: 1, nota: 21, vend: 4, tipo: 'P', item: 1, base: 1000, comissao: 30 }];
		mockBanco.pgto = [{ id: 62, nota: 21, vend: 4, titulo: 41, base: 250, comissao: 7.5 }, { id: 63, nota: 21, vend: 4, titulo: 42, base: 750, comissao: 22.5 }];
		const x = await svc.analisar(null, linha(mockBanco.pgto[1]));
		expect(x).toMatchObject({ modo: 'nota', editavel: true });
		await svc.gravar('T', x, svc.validar(x, [{ chave: 'P-1', comissao: 40 }]).novos);
		expect(mockBanco.pgto.map((c) => [c.base, c.comissao])).toEqual([[250, 10], [750, 30]]);
	});

	test('itens só da nota com parcela paga: a alteração vai só para as parcelas sem pagamento, pela base', async () => {
		// Nota de 1.000 em três parcelas; a primeira (250) já teve o pagamento gerado com 7,50
		mockBanco.ger = [{ id: 1, nota: 24, vend: 4, tipo: 'P', item: 1, base: 1000, comissao: 30 }];
		mockBanco.pgto = [
			{ id: 80, nota: 24, vend: 4, titulo: 51, base: 250, comissao: 7.5, data_pgto: '2026-11-20' },
			{ id: 81, nota: 24, vend: 4, titulo: 52, base: 250, comissao: 7.5 },
			{ id: 82, nota: 24, vend: 4, titulo: 53, base: 500, comissao: 15 },
		];
		const x = await svc.analisar(null, linha(mockBanco.pgto[1]));
		expect(x).toMatchObject({ modo: 'nota', editavel: true, diferenca: null, pagas: [] });
		expect(x.alvos.map((c) => c.codigo)).toEqual([81, 82]);
		expect(x.mantidas.map((c) => c.codigo)).toEqual([80]);
		// Novo total 45: a paga fica com 7,50 e os 37,50 restantes vão para as outras na proporção 250/500
		const g = await svc.gravar('T', x, svc.validar(x, [{ chave: 'P-1', comissao: 45 }]).novos);
		expect(mockBanco.pgto.map((c) => c.comissao)).toEqual([7.5, 12.5, 25]);
		expect(g.alteradas).toEqual([81, 82]);
		expect(mockBanco.execs.some((e) => /UPDATE principal\.comis_pgto/.test(e.sql) && e.r.codigo === 80)).toBe(false);
	});

	test('itens só da nota: aberta pela parcela paga, a alteração também vai para as outras', async () => {
		mockBanco.ger = [{ id: 1, nota: 25, vend: 4, tipo: 'P', item: 1, base: 1000, comissao: 30 }];
		mockBanco.pgto = [
			{ id: 83, nota: 25, vend: 4, titulo: 54, base: 500, comissao: 15, comissao_paga: 15 },
			{ id: 84, nota: 25, vend: 4, titulo: 55, base: 500, comissao: 15 },
		];
		const x = await svc.analisar(null, linha(mockBanco.pgto[0]));
		expect(x).toMatchObject({ editavel: true });
		expect(x.alvos.map((c) => c.codigo)).toEqual([84]);
		await svc.gravar('T', x, svc.validar(x, [{ chave: 'P-1', comissao: 20 }]).novos);
		expect(mockBanco.pgto.map((c) => c.comissao)).toEqual([15, 5]);
	});

	test('itens só da nota: todas as parcelas pagas é 409; redução abaixo do já pago é 422', async () => {
		mockBanco.ger = [{ id: 1, nota: 26, vend: 4, tipo: 'P', item: 1, base: 1000, comissao: 30 }];
		mockBanco.pgto = [
			{ id: 85, nota: 26, vend: 4, titulo: 56, base: 500, comissao: 15, data_pgto: '2026-11-20' },
			{ id: 86, nota: 26, vend: 4, titulo: 57, base: 500, comissao: 15, data_pgto: '2026-11-20' },
		];
		const todas = await svc.analisar(null, linha(mockBanco.pgto[0]));
		expect(todas).toMatchObject({ editavel: false, pagas: [85, 86] });
		expect(todas.motivo).toMatch(/todas as parcelas desta nota/);

		mockBanco.pgto[1].data_pgto = null;
		const x = await svc.analisar(null, linha(mockBanco.pgto[1]));
		expect(x.editavel).toBe(true);
		// Novo total 10 < 15 já pagos: nada é gravado
		await expect(svc.gravar('T', x, svc.validar(x, [{ chave: 'P-1', comissao: 10 }]).novos)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/menor que a já paga/) });
		expect(mockBanco.pgto[1].comissao).toBe(15);
	});

	test('itens só de outras parcelas: consulta; parcela dividida por cartão: não edita', async () => {
		mockBanco.ger = [{ id: 1, nota: 22, vend: 4, tipo: 'P', item: 1, base: 100, comissao: 3, titulo: 99 }];
		mockBanco.pgto = [{ id: 64, nota: 22, vend: 4, titulo: 43, base: 100, comissao: 3 }];
		expect(await svc.analisar(null, linha(mockBanco.pgto[0]))).toMatchObject({ modo: 'consulta', editavel: false });
		mockBanco.ger = [{ id: 1, nota: 23, vend: 4, tipo: 'P', item: 1, base: 100, comissao: 3, titulo: 44 }];
		mockBanco.pgto = [{ id: 65, nota: 23, vend: 4, titulo: 44, base: 50, comissao: 1.5 }, { id: 66, nota: 23, vend: 4, titulo: 44, base: 50, comissao: 1.5 }];
		expect(await svc.analisar(null, linha(mockBanco.pgto[0]))).toMatchObject({ editavel: false, motivo: expect.stringMatching(/dividida/) });
	});
});

describe('sobre pedido', () => {
	beforeEach(() => {
		// Pedido 7 faturado nas notas 30 e 31; o item 1 está nas duas notas, o item 2 só na 30; outro vendedor (9) no pedido
		mockBanco.orca = [
			{ id: 101, pedido: 7, vend: 4, tipo: 'P', item: 1, base: 500, comissao: 10 },
			{ id: 102, pedido: 7, vend: 4, tipo: 'P', item: 2, base: 300, comissao: 6 },
			{ id: 103, pedido: 7, vend: 9, tipo: 'P', item: 1, base: 500, comissao: 20 },
		];
		mockBanco.ger = [
			{ id: 1, nota: 30, vend: 4, pedido: 7, tipo: 'P', item: 1, base: 500, comissao: 10 },
			{ id: 2, nota: 30, vend: 4, pedido: 7, tipo: 'P', item: 2, base: 300, comissao: 6 },
			{ id: 3, nota: 31, vend: 4, pedido: 7, tipo: 'P', item: 1, base: 500, comissao: 10 },
		];
		mockBanco.pgto = [{ id: 70, nota: 30, vend: 4, base: 800, comissao: 16 }, { id: 71, nota: 31, vend: 4, base: 500, comissao: 10 }];
	});

	test('origem pela linha: itens do pedido, notas afetadas e propagação a todas as notas', async () => {
		mockBanco.parametros.COMIS_ORC = 'N'; // o parâmetro não decide
		const x = await svc.analisar(null, linha(mockBanco.pgto[0]));
		expect(x).toMatchObject({ origem: 'pedido', modo: 'pedido', pedidos: [7], notas: [30, 31], editavel: true });
		expect(x.alvos.map((c) => c.codigo)).toEqual([70, 71]);
		expect(x.limites.P).toEqual({ base: 800, outros: 20, teto: 780 });
		await svc.gravar('T', x, svc.validar(x, [{ chave: '7-P-1', comissao: 25 }]).novos);
		expect(mockBanco.orca.find((g) => g.id === 101).comissao).toBe(25);
		expect(mockBanco.ger.map((g) => g.comissao)).toEqual([25, 6, 25]);
		expect(mockBanco.pgto.map((c) => c.comissao)).toEqual([31, 25]);
		expect(mockBanco.execs.some((e) => /UPDATE principal\.vend_orca D/.test(e.sql))).toBe(true);
	});

	test('pagamento gerado em outra nota do pedido: nada é editável', async () => {
		mockBanco.pgto[1].comissao_paga = 10;
		const x = await svc.analisar(null, linha(mockBanco.pgto[0]));
		expect(x).toMatchObject({ editavel: false, pagas: [71] });
		expect(x.motivo).toMatch(/71/);
	});
});

// ---- rotas (controller) ----
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_financeiro', () => ({ transaction: jest.fn(async (fn) => fn('T')), query: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async (t, l) => l) }));

describe('rotas /comissao_gerenciador/:id/itens', () => {
	const helper = require('../../utils/helper.util');
	const db = require('../../databases/sq_principal');
	const auditoria = require('../../utils/auditoria');
	const ctrl = require('../../controllers/vendas/comissao_gerenciador');
	const chamar = async (fn, req) => {
		const res = { status: jest.fn(function (s) { this.codigo = s; return this; }), json: jest.fn(function (b) { this.corpo = b; return this; }) };
		res.codigo = 200;
		await fn({ userId: 1, params: { id: '50' }, query: {}, body: {}, ...req }, res);
		return res;
	};
	beforeEach(() => {
		helper.verificarPermissao.mockImplementation(async () => true);
		mockBanco.ger = [{ id: 1, nota: 10, vend: 4, tipo: 'P', item: 1, base: 1000, comissao: 30 }];
		mockBanco.pgto = [{ id: 50, nota: 10, vend: 4, titulo: 0, base: 1000, comissao: 30 }];
		// A listagem (visiveis) devolve a comissão 50
		db.query.mockImplementation(async (sql) => (/CP\.CODIGO AS codigo/.test(sql)
			? mockBanco.pgto.map((c) => ({ codigo: c.id, nota: c.nota, vendedor: c.vend, titulo_receber: c.titulo, comissao: c.comissao, base: c.base, base_efetiva: c.base, ent_sai: 'S', paga: mockPaga(c) ? 1 : 0, orfa_nota: 0, numero_nf: 5010, serie: '1' }))
			: []));
	});

	test('GET exige 072.04 (dados restritos)', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '072.04');
		const r = await chamar(ctrl.itens);
		expect(r.codigo).toBe(403);
		expect(r.corpo.message).toMatch(/072\.04|dados restritos/);
	});

	test('GET devolve as abas, os alvos e o total só com 072.07', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '072.07');
		const r = await chamar(ctrl.itens);
		expect(r.codigo).toBe(200);
		expect(r.corpo).toMatchObject({ origem: 'faturamento', editavel: true, total_visivel: false, alvos: [expect.objectContaining({ codigo: 50 })] });
		expect(r.corpo.produtos[0]).toMatchObject({ chave: 'P-1', base: 1000, comissao: 30, total: null });
		expect(r.corpo.servicos).toEqual([]);
	});

	test('PUT sem 072.03: 403', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '072.03');
		const r = await chamar(ctrl.gravarItens, { body: { itens: [{ chave: 'P-1', comissao: 40 }], confirmar: [50] } });
		expect(r.codigo).toBe(403);
	});

	test('PUT com as comissões confirmadas diferentes: 409; acima do limite: 422', async () => {
		let r = await chamar(ctrl.gravarItens, { body: { itens: [{ chave: 'P-1', comissao: 40 }], confirmar: [50, 51] } });
		expect(r.codigo).toBe(409);
		r = await chamar(ctrl.gravarItens, { body: { itens: [{ chave: 'P-1', comissao: 2000 }], confirmar: [50] } });
		expect(r.codigo).toBe(422);
		expect(mockBanco.pgto[0].comissao).toBe(30);
	});

	test('PUT com diferença sem confirmar: 409; confirmado grava e registra o log', async () => {
		mockBanco.pgto[0].comissao = 35;
		let r = await chamar(ctrl.gravarItens, { body: { itens: [{ chave: 'P-1', comissao: 40 }], confirmar: [50] } });
		expect(r.codigo).toBe(409);
		expect(r.corpo.message).toMatch(/soma dos itens/);
		r = await chamar(ctrl.gravarItens, { body: { itens: [{ chave: 'P-1', comissao: 40 }], confirmar: [50], confirmar_diferenca: true } });
		expect(r.codigo).toBe(200);
		expect(mockBanco.pgto[0].comissao).toBe(40);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'comis_pgto', registroId: 50, acao: 'A' }));
	});

	test('prévia e relatório ligam o item à nota por CHAVE_MVTO + ITEM (CHAVE é o código do produto)', async () => {
		db.query.mockImplementation(async (sql) => { mockBanco.sqls.push(sql); return /CP\.CODIGO AS codigo/.test(sql) ? [{ codigo: 50, nota: 10, vendedor: 4, titulo_receber: 0, comissao: 30, base: 1000, base_efetiva: 1000, base_venda: 1000, orfa_nota: 0, paga: 0, liberado: 'S' }] : []; });
		mockBanco.sqls = [];
		await chamar(ctrl.resumo);
		const sql = mockBanco.sqls.find((q) => /FROM principal\.comis_ger CG/.test(q));
		expect(sql).toMatch(/MP\.CHAVE_MVTO = CG\.COD_NF AND MP\.ITEM = CG\.ITEM/);
		expect(sql).not.toMatch(/MP\.CODIGO = CG\.CHAVE/);
	});

	test('filtro atacado/varejo do cliente (opção do relatório) e campo no filtro avançado', async () => {
		const { condicoes } = ctrl._teste;
		const c = await condicoes({ userId: 1, query: {} }, { atacado_varejo: 'A' });
		expect(c.where).toMatch(/C\.ATAC_VAREJO = :atacado_varejo/);
		expect(c.repl.atacado_varejo).toBe('A');
		expect((await condicoes({ userId: 1, query: {} }, { atacado_varejo: 'X' })).where).not.toMatch(/ATAC_VAREJO/);
		const filtros = require('../../controllers/vendas/comissao_gerenciador_filtros');
		expect(filtros.campos().atacado_varejo).toMatchObject({ tipo: 'lista', sql: 'C.ATAC_VAREJO' });
		expect(filtros.colunas().atacado_varejo.sql).toMatch(/Atacado/);
	});

	test('contas a receber do vendedor: 102.01 e 072.04, só o próprio sem 072.02, vínculo pelo CPF e empresas liberadas', async () => {
		const filiais = require('../../utils/filiais_usuario');
		const sqls = [];
		db.query.mockImplementation(async (sql, o) => {
			sqls.push({ sql, r: o.replacements });
			if (/FROM publico\.cad_vend V WHERE/.test(sql)) return [{ codigo: 1, nome: 'Vendedor A', cpf: '12345678901' }, { codigo: 2, nome: 'Vendedor B', cpf: '' }];
			if (/FROM financeiro\.ct_receb R/.test(sql)) {
				return [
					{ vendedor: 1, codigo: 900, filial: 1, cliente: 77, cliente_nome: 'Cliente A', documento: 'D-1', parcela: 1, lancamento: '2026-11-01', valor: 100, juros: 0, acrescimo: 0, desconto: 0, vencimento: '2026-12-10', data_pgto: '0000-00-00', valor_pago: 0 },
					{ vendedor: 1, codigo: 901, filial: 1, cliente: 77, cliente_nome: 'Cliente A', documento: 'D-2', parcela: 2, lancamento: '2026-11-01', valor: 50.5, juros: 1, acrescimo: 0, desconto: 0, vencimento: '2027-01-10', data_pgto: null, valor_pago: 0 },
				];
			}
			return [];
		});
		// Sem 102.01: 403 com o caminho
		helper.verificarPermissao.mockImplementation(async (c) => c !== '102.01');
		let r = await chamar(ctrl.contasReceberVendedor, { query: { vendedores: '1' } });
		expect(r.codigo).toBe(403);
		expect(r.corpo.message).toMatch(/102\.01/);
		// Sem 072.02: outro vendedor é 403
		helper.verificarPermissao.mockImplementation(async (c) => c !== '072.02');
		r = await chamar(ctrl.contasReceberVendedor, { userId: 1, query: { vendedores: '1,2' } });
		expect(r.codigo).toBe(403);
		// Com tudo: só os títulos do vendedor com CPF, situação pendentes, empresas liberadas
		helper.verificarPermissao.mockImplementation(async () => true);
		filiais.condicao.mockImplementationOnce(async () => ' AND R.FILIAL IN (1)');
		r = await chamar(ctrl.contasReceberVendedor, { query: { vendedores: '1,2', vencimento_inicio: '2026-12-01', situacao: 'pendentes' } });
		expect(r.codigo).toBe(200);
		const sql = sqls.find((x) => /FROM financeiro\.ct_receb R/.test(x.sql));
		expect(sql.sql).toMatch(/R\.VALOR_PAGO = 0/);
		expect(sql.sql).toMatch(/R\.FILIAL IN \(1\)/);
		expect(sql.sql).toMatch(/R\.VENCIMENTO >= :vencimento_inicio/);
		expect(sql.r.vencimento_inicio).toBe('2026-12-01');
		expect(r.corpo.vendedores.map((v) => [v.vendedor, v.cpf_informado, v.titulos.length, v.totais.valor])).toEqual([[1, true, 2, 150.5], [2, false, 0, 0]]);
		expect(r.corpo.vendedores[0].titulos[0]).toMatchObject({ codigo: 900, data_pgto: null, vencimento: '2026-12-10' });
		// Situação desconhecida: 422
		r = await chamar(ctrl.contasReceberVendedor, { query: { vendedores: '1', situacao: 'xyz' } });
		expect(r.codigo).toBe(422);
	});
});
