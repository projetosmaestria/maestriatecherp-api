/*
 * Exclusão da nota faturada a partir de pedido (decisão 17 da etapa 1 do faturamento de saída), sem banco: devolve ao
 * pedido as quantidades da nota, os lotes (pela rotina de lotes), recalcula a situação, libera as parcelas e apaga os
 * títulos do responsável financeiro em aberto.
 * Rodar: npx jest test/vendas/faturar_pedido_estorno
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockEstado = { chamadas: [], tipo: '1' };
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, o = {}) => {
		mockEstado.chamadas.push({ sql, r: o.replacements || {} });
		if (/FROM `?teste_principal`?\.pedidos_nf/.test(sql)) return [{ PEDIDO: 702, TIPO: mockEstado.tipo }];
		if (/FROM `?teste_principal`?\.itens_ped_fatur/.test(sql)) return [{ SEQUENCIA: 1, PROD_SERV: 'P', QTDE_MOV: 4, QTDE_FATURADA: 4 }];
		if (/FROM `?teste_principal`?\.pro_orca/.test(sql)) return [{ APROVADO: 'A', QUANTIDADE: 10, QTDE_MOV: 0, QTDE_FATURADA: 0, QTDE_SEPARADA: 10 }];
		if (/FROM `?teste_principal`?\.ser_orca/.test(sql)) return [];
		if (/AGRUP_DESTINO g/.test(sql)) return [{ g: 906 }, { g: 907 }];
		return [];
	}),
}));
jest.mock('../../services/estoque/lotes', () => ({ estornarLotesPedido: jest.fn(async () => 0) }));

const lotes = require('../../services/estoque/lotes');
const { devolverPedidos } = require('../../services/vendas/faturar_pedido/estorno');

const sqls = (re) => mockEstado.chamadas.filter((c) => re.test(c.sql));

beforeEach(() => { mockEstado.chamadas = []; mockEstado.tipo = '1'; lotes.estornarLotesPedido.mockClear(); });

test('devolve quantidades, lotes, situação AI, parcelas e títulos do responsável', async () => {
	const r = await devolverPedidos(99256, {});
	expect(r).toEqual([{ pedido: 702, situacao: 'AI' }]);
	const [item] = sqls(/UPDATE `?teste_principal`?\.pro_orca/);
	expect(item.sql).toMatch(/QTDE_MOV = GREATEST\(0, QTDE_MOV - :mov\)/);
	expect(item.sql).toMatch(/QTDE_SEPARADA = QTDE_SEPARADA \+ :mov/);
	expect(item.r).toMatchObject({ mov: 4, fat: 4, pedido: 702, seq: 1 });
	expect(lotes.estornarLotesPedido).toHaveBeenCalledWith(expect.objectContaining({ pedido: 702, nota: 99256, contrato: false }));
	expect(sqls(/UPDATE `?teste_principal`?\.cad_orca SET SITUACAO/)[0].r).toMatchObject({ situacao: 'AI', sitSepar: 'I' });
	expect(sqls(/UPDATE `?teste_principal`?\.par_orca SET FATURADO = 'N'/)).toHaveLength(1);
	expect(sqls(/DELETE FROM `?teste_principal`?\.pedidos_nf/)).toHaveLength(1);
	const [resp] = sqls(/DELETE FROM `?teste_financeiro`?\.ct_receb/);
	expect(resp.sql).toMatch(/CHAVE_MVTO = 0 AND IFNULL\(VALOR_PAGO, 0\) = 0/);
	expect(resp.r.lista).toEqual([906, 907]);
});

test('contrato mantém QTDE_MOV', async () => {
	mockEstado.tipo = '4';
	await devolverPedidos(1, {});
	expect(sqls(/UPDATE `?teste_principal`?\.pro_orca/)[0].sql).not.toMatch(/QTDE_MOV = GREATEST/);
	expect(lotes.estornarLotesPedido).toHaveBeenCalledWith(expect.objectContaining({ contrato: true }));
});

test('nota com dois pedidos (etapa 3): devolve os dois e apaga os vínculos de cada um', async () => {
	const db = require('../../databases/sq_principal');
	const original = db.query.getMockImplementation();
	db.query.mockImplementation(async (sql, o = {}) => {
		mockEstado.chamadas.push({ sql, r: o.replacements || {} });
		if (/FROM `?teste_principal`?\.pedidos_nf/.test(sql)) return [{ PEDIDO: 701, TIPO: '1' }, { PEDIDO: 702, TIPO: '1' }];
		if (/FROM `?teste_principal`?\.itens_ped_fatur/.test(sql)) return [{ SEQUENCIA: 1, PROD_SERV: 'P', QTDE_MOV: 4, QTDE_FATURADA: 4 }];
		if (/FROM `?teste_principal`?\.pro_orca/.test(sql)) return [{ APROVADO: 'A', QUANTIDADE: 10, QTDE_MOV: 6, QTDE_FATURADA: 6, QTDE_SEPARADA: 0 }];
		return [];
	});
	try {
		const r = await devolverPedidos(9001, {});
		expect(r).toEqual([{ pedido: 701, situacao: 'FP' }, { pedido: 702, situacao: 'FP' }]);
		expect(sqls(/UPDATE `?teste_principal`?\.pro_orca/).map((c) => c.r.pedido)).toEqual([701, 702]);
		expect(sqls(/DELETE FROM `?teste_principal`?\.itens_ped_fatur/).map((c) => c.r.pedido)).toEqual([701, 702]);
		expect(sqls(/UPDATE `?teste_principal`?\.cad_orca SET SITUACAO/).map((c) => c.r.pedido)).toEqual([701, 702]);
		expect(sqls(/UPDATE `?teste_principal`?\.par_orca SET FATURADO = 'N'/).map((c) => c.r.pedido)).toEqual([701, 702]);
		expect(lotes.estornarLotesPedido).toHaveBeenCalledTimes(2);
	} finally {
		db.query.mockImplementation(original);
	}
});
