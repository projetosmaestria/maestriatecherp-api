/*
 * Vendedores e comissão do pedido na gravação pela API (services/vendas/comissao_motor/pedido_vendedores.js; decisão 12 do
 * Gerador sobre pedido, docs/comissoes/gravacao_pedido.md): lista de vendedores do registro novo (VENDEDOR_SEC e associados),
 * troca do 1º na alteração e comissão só com COMIS_ORC = S. Banco simulado em memória.
 * Rodar: npx jest test/vendas/pedido_vendedores.test.js
 */
const mockBanco = {
	parametros: { VENDEDOR_SEC: 'V', COMIS_ORC: 'N' },
	vendedores: { 4: 'S', 7: 'S', 8: 'N', 9: 'S', 12: 'S' },
	clientes: { 30: 7 },
	assoc: [],
	vend_orca: [],
	gerorca: [],
	proximo: 100,
};
const mockExecutados = [];

jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'principal', PUB: () => 'publico', FIN: () => 'financeiro',
	emTransacao: (tx, rotina) => rotina(tx || 'tx'),
	consultar: jest.fn(async (sql, r) => {
		if (/FROM principal\.parametros/.test(sql)) return [mockBanco.parametros];
		if (/FROM publico\.assoc_vend/.test(sql)) return mockBanco.assoc.filter((a) => a.v === r.vendedor).map((a) => ({ a: a.a }));
		if (/FROM publico\.cad_clie/.test(sql)) return mockBanco.clientes[r.cliente] ? [{ v: mockBanco.clientes[r.cliente] }] : [];
		if (/FROM publico\.cad_vend/.test(sql)) return r.codigos.filter((c) => mockBanco.vendedores[c]).map((c) => ({ c, s: mockBanco.vendedores[c] }));
		if (/FROM principal\.vend_orca/.test(sql)) return mockBanco.vend_orca.filter((x) => x.orcamento === r.codigo).sort((a, b) => a.seq - b.seq).map((x) => ({ id: x.id, vendedor: x.vendedor, seq: x.seq }));
		if (/FOR UPDATE/.test(sql)) return [];
		throw new Error(`consulta não simulada: ${sql}`);
	}),
	inserir: jest.fn(async (sql, r) => {
		mockBanco.vend_orca.push({ id: mockBanco.proximo++, orcamento: r.codigo, vendedor: r.vendedor, seq: r.seq, comissionado: r.comissionado });
		return mockBanco.proximo - 1;
	}),
	executar: jest.fn(async (sql, r) => {
		mockExecutados.push(sql.replace(/\s+/g, ' '));
		if (/DELETE FROM principal\.vend_orca/.test(sql)) mockBanco.vend_orca = mockBanco.vend_orca.filter((x) => !r.ids.includes(x.id));
		else if (/UPDATE principal\.vend_orca/.test(sql)) Object.assign(mockBanco.vend_orca.find((x) => x.id === r.id), { vendedor: r.vendedor, comissionado: r.comissionado });
	}),
}));

const mockLeitorPedido = jest.fn();
jest.mock('../../services/vendas/comissao_motor/pedido_dados', () => ({ leitor: () => ({ pedido: mockLeitorPedido }) }));
jest.mock('../../services/vendas/comissao_calculo/pedido', () => ({
	calcularPedido: jest.fn(() => ({ gravadas: [{ vendedor: 4, item: 1, chave: 70, tipo: 'P', base: 100, comissao: 5 }], avisos: [] })),
}));
const mockGravarPedido = jest.fn(async () => {});
jest.mock('../../services/vendas/comissao_motor/pedido', () => ({ gravarPedido: (...a) => mockGravarPedido(...a) }));

const vp = require('../../services/vendas/comissao_motor/pedido_vendedores');

const lista = (codigo) => mockBanco.vend_orca.filter((x) => x.orcamento === codigo).sort((a, b) => a.seq - b.seq).map((x) => [x.seq, x.vendedor, x.comissionado]);

beforeEach(() => {
	mockBanco.parametros = { VENDEDOR_SEC: 'V', COMIS_ORC: 'N' };
	mockBanco.assoc = [];
	mockBanco.vend_orca = [];
	mockExecutados.length = 0;
	mockGravarPedido.mockClear();
	mockLeitorPedido.mockReset();
});

describe('registro novo: lista de vendedores como o desktop', () => {
	test('VENDEDOR_SEC = V: só o vendedor do pedido, com o COMISSIONADO do cadastro', async () => {
		await vp.gravarVendedores('tx', { codigo: 1, vendedor: 8, cliente: 30, usuario: 4, novo: true });
		expect(lista(1)).toEqual([[1, 8, 'N']]);
	});

	test('VENDEDOR_SEC = L: o usuário logado entra em 2º, sem repetir quando é o próprio vendedor', async () => {
		mockBanco.parametros.VENDEDOR_SEC = 'L';
		await vp.gravarVendedores('tx', { codigo: 1, vendedor: 9, usuario: 4, novo: true });
		await vp.gravarVendedores('tx', { codigo: 2, vendedor: 4, usuario: 4, novo: true });
		expect(lista(1)).toEqual([[1, 9, 'S'], [2, 4, 'S']]);
		expect(lista(2)).toEqual([[1, 4, 'S']]);
	});

	test('VENDEDOR_SEC = C: o vendedor do cadastro do cliente entra em 2º', async () => {
		mockBanco.parametros.VENDEDOR_SEC = 'C';
		await vp.gravarVendedores('tx', { codigo: 1, vendedor: 9, cliente: 30, usuario: 4, novo: true });
		expect(lista(1)).toEqual([[1, 9, 'S'], [2, 7, 'S']]);
	});

	test('associados do vendedor depois do secundário, sem repetir e sem código inexistente', async () => {
		mockBanco.parametros.VENDEDOR_SEC = 'L';
		mockBanco.assoc = [{ v: 9, a: 4 }, { v: 9, a: 12 }, { v: 9, a: 55 }];
		await vp.gravarVendedores('tx', { codigo: 1, vendedor: 9, usuario: 4, novo: true });
		expect(lista(1)).toEqual([[1, 9, 'S'], [2, 4, 'S'], [3, 12, 'S']]);
	});

	test('sem vendedor no pedido: só o secundário (nunca vendedor 0)', async () => {
		mockBanco.parametros.VENDEDOR_SEC = 'L';
		await vp.gravarVendedores('tx', { codigo: 1, vendedor: 0, usuario: 4, novo: true });
		expect(lista(1)).toEqual([[1, 4, 'S']]);
		await vp.gravarVendedores('tx', { codigo: 2, vendedor: 0, usuario: 0, novo: true });
		expect(lista(2)).toEqual([]);
	});

	test('alteração de registro sem a lista (gravado antes): a lista é criada', async () => {
		await vp.gravarVendedores('tx', { codigo: 1, vendedor: 9, usuario: 4 });
		expect(lista(1)).toEqual([[1, 9, 'S']]);
	});
});

describe('alteração com a lista gravada (decisão 4)', () => {
	test('mesmo vendedor: nada muda', async () => {
		mockBanco.vend_orca = [{ id: 1, orcamento: 5, vendedor: 9, seq: 1, comissionado: 'S' }, { id: 2, orcamento: 5, vendedor: 4, seq: 2, comissionado: 'S' }];
		const r = await vp.gravarVendedores('tx', { codigo: 5, vendedor: 9, usuario: 4 });
		expect(r.trocado).toBeNull();
		expect(mockExecutados).toHaveLength(0);
	});

	test('vendedor trocado: só o 1º muda, secundários e indicações ficam; a comissão do item acompanha', async () => {
		mockBanco.vend_orca = [{ id: 1, orcamento: 5, vendedor: 9, seq: 1, comissionado: 'S' }, { id: 2, orcamento: 5, vendedor: 4, seq: 2, comissionado: 'S' }];
		const r = await vp.gravarVendedores('tx', { codigo: 5, vendedor: 8, usuario: 4 });
		expect(r.trocado).toEqual({ de: 9, para: 8 });
		expect(lista(5)).toEqual([[1, 8, 'N'], [2, 4, 'S']]);
		expect(mockExecutados.some((s) => /UPDATE principal\.comis_gerorca SET VEND/.test(s))).toBe(true);
	});

	test('novo vendedor já estava mais abaixo na lista: essa linha sai (sem vendedor repetido)', async () => {
		mockBanco.vend_orca = [{ id: 1, orcamento: 5, vendedor: 9, seq: 1, comissionado: 'S' }, { id: 2, orcamento: 5, vendedor: 4, seq: 2, comissionado: 'S' }];
		await vp.gravarVendedores('tx', { codigo: 5, vendedor: 4, usuario: 4 });
		expect(lista(5)).toEqual([[1, 4, 'S']]);
	});

	test('vendedor que não existe no cadastro: a lista fica como está', async () => {
		mockBanco.vend_orca = [{ id: 1, orcamento: 5, vendedor: 9, seq: 1, comissionado: 'S' }];
		await vp.gravarVendedores('tx', { codigo: 5, vendedor: 999 });
		expect(lista(5)).toEqual([[1, 9, 'S']]);
	});
});

describe('comissão do pedido (só com COMIS_ORC = S)', () => {
	test('comissão sobre o faturamento: nada é calculado', async () => {
		const r = await vp.calcularComissao(5);
		expect(r).toMatchObject({ calculada: false, motivo: 'faturamento' });
		expect(mockLeitorPedido).not.toHaveBeenCalled();
	});

	test('sobre o pedido sem vendedores: não calcula', async () => {
		mockBanco.parametros.COMIS_ORC = 'S';
		mockLeitorPedido.mockResolvedValue({ vendedores: [], parcelas: [] });
		const r = await vp.calcularComissao(5);
		expect(r).toMatchObject({ calculada: false, motivo: 'sem_vendedor' });
		expect(mockGravarPedido).not.toHaveBeenCalled();
	});

	test('sobre o pedido: grava os itens e os totais pela rotina do Gerador (todos os vendedores)', async () => {
		mockBanco.parametros.COMIS_ORC = 'S';
		const vendedores = [{ CODIGO: 1, VENDEDOR: 4, SEQ: 1 }];
		mockLeitorPedido.mockResolvedValue({ vendedores, parcelas: [] });
		const r = await vp.calcularComissao(5);
		expect(r).toMatchObject({ calculada: true, comissao: 5 });
		expect(mockGravarPedido).toHaveBeenCalledWith('tx', 5, [expect.objectContaining({ vendedor: 4, item: 1, tipo: 'P', base: 100, comissao: 5 })], vendedores, 0);
	});
});
