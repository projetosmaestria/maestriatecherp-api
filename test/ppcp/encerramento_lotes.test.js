/*
 * Lotes/séries no encerramento da OP e no lote de montagem (etapa 5), sem banco:
 *   - escolha dos lotes do componente: informados > ajuste de empenho do desktop (quando soma) > FIFO automático do
 *     desktop (LoteSerieAutomatico: ordem do código, até o saldo) > pendente com a sugestão parcial;
 *   - rotina de lotes por documento (services/estoque/lotes.js): separação do pedido/OP, pedido de compra e montagem.
 * Rodar: npx jest test/ppcp/encerramento_lotes
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn() }));

const { lotesDoComponente } = require('../../controllers/ppcp/ordens_producao_encerramento');
const { sugerirFifo } = require('../../services/estoque/lotes_consultas');
const lotes = require('../../services/estoque/lotes');

describe('escolha FIFO do desktop', () => {
	test('ordem do código, não da validade, até o saldo de cada lote', () => {
		const r = sugerirFifo([{ id: 9, saldo: 10 }, { id: 3, saldo: 4 }, { id: 5, saldo: 2 }], 7);
		expect(r).toEqual({ sugestao: [{ id: 3, quantidade: 4 }, { id: 5, quantidade: 2 }, { id: 9, quantidade: 1 }], falta: 0 });
	});
	test('saldo insuficiente devolve a falta', () => {
		expect(sugerirFifo([{ id: 1, saldo: 2 }], 5)).toEqual({ sugestao: [{ id: 1, quantidade: 2 }], falta: 3 });
	});
});

describe('lotes do componente no encerramento', () => {
	const saldos = [{ id: 1, saldo: 3 }, { id: 2, saldo: 10 }];
	test('informados têm prioridade', () => {
		const r = lotesDoComponente({ total: 5, informados: [{ lote_serie_id: 2, quantidade: 5 }], empenho: [{ lote_serie: 1, quantidade: 5 }], saldos });
		expect(r.origem).toBe('informado');
		expect(r.lotes).toEqual([{ lote_serie_id: 2, quantidade: 5 }]);
	});
	test('ajuste de empenho do desktop quando soma a quantidade', () => {
		const r = lotesDoComponente({ total: 5, empenho: [{ lote_serie: 2, quantidade: 4 }, { lote_serie: 1, quantidade: 1 }], saldos });
		expect(r.origem).toBe('empenho');
	});
	test('empenho que não soma cai na escolha automática FIFO', () => {
		const r = lotesDoComponente({ total: 5, empenho: [{ lote_serie: 2, quantidade: 1 }], saldos });
		expect(r).toEqual({ lotes: [{ lote_serie: 1, quantidade: 3 }, { lote_serie: 2, quantidade: 2 }], origem: 'automatico' });
	});
	test('sem saldo suficiente fica pendente com a sugestão parcial', () => {
		const r = lotesDoComponente({ total: 20, saldos });
		expect(r.pendente).toBe(true);
		expect(r.falta).toBe(7);
		expect(r.sugestao).toHaveLength(2);
	});
	test('sem lote nenhum com saldo fica pendente', () => {
		expect(lotesDoComponente({ total: 1, saldos: [] })).toEqual({ pendente: true, sugestao: [], falta: 1 });
	});
});

function ambFalso() {
	const sqls = [];
	const amb = {
		PRI: 'teste_principal', PUB: 'teste_publico', transaction: {},
		seq: { query: jest.fn(async (sql, o) => { sqls.push({ sql: sql.replace(/\s+/g, ' ').trim(), r: o.replacements }); return [{ affectedRows: 1 }]; }) },
		exec: jest.fn(async (sql, r) => { sqls.push({ sql: sql.replace(/\s+/g, ' ').trim(), r }); return []; }),
	};
	return { amb, sqls };
}

describe('lotes por documento (rotina de lotes)', () => {
	test('separação da OP e do pedido de venda', async () => {
		const { amb, sqls } = ambFalso();
		await lotes.apagarReservaOrca(amb, { producao: 7 });
		await lotes.apagarReservaOrca(amb, { orcamento: 8 });
		expect(sqls.map((x) => x.sql)).toEqual([
			'DELETE FROM teste_principal.lotes_series_orca WHERE LIG_ID_PRODUCAO = :producao',
			'DELETE FROM teste_principal.lotes_series_orca WHERE ORCAMENTO = :orcamento',
		]);
		expect(await lotes.apagarReservaOrca(amb, {})).toBe(0);
	});
	test('pedido de compra: baixar apaga os lotes sem movimento nem estoque e a separação; reabrir zera o movimento', async () => {
		const { amb, sqls } = ambFalso();
		await lotes.lotesPedidoCompra(amb, { ordem: 12, acao: 'baixar' });
		expect(sqls[0].sql).toMatch(/^DELETE FROM teste_publico\.lotes_series WHERE CODIGO NOT IN \(SELECT LOTE_SERIE FROM teste_principal\.lote_serie_setor/);
		expect(sqls[1].sql).toBe('DELETE FROM teste_principal.lotes_series_comp WHERE ORDEM = :ordem');
		sqls.length = 0;
		await lotes.lotesPedidoCompra(amb, { ordem: 12, acao: 'reabrir' });
		expect(sqls.map((x) => x.sql)).toEqual([
			'UPDATE teste_principal.lotes_series_comp SET QTDE_MOV = 0 WHERE ORDEM = :ordem',
			'DELETE FROM teste_principal.lotes_series_comp WHERE QTDE_MOV <= 0 AND QTDE_SEPARADA <= 0 AND ORDEM = :ordem',
			"DELETE FROM teste_principal.lotes_series_ped_fatur WHERE COMP_VEND = 'C' AND PEDIDO = :ordem",
		]);
		await expect(lotes.lotesPedidoCompra(amb, { ordem: 12, acao: 'cancelar' })).rejects.toThrow('ação inválida');
	});
	test('lote de montagem: montado dos componentes e lotes do produto montado', async () => {
		const { amb, sqls } = ambFalso();
		await lotes.concluirMontagem(amb, { lote: 4, componentes: [{ item: 1, seq: 2, lotes: [{ lote_serie: 30, quantidade: 3 }] }], acabados: [{ item: 1, lotes: [{ lote_serie: 50, quantidade: 2 }] }] });
		expect(sqls[0].sql).toMatch(/^INSERT INTO teste_principal\.lotes_series_comp_lote .* QTDE_SEPARADA = 0$/);
		expect(sqls[0].r).toMatchObject({ lote: 4, item: 1, seq: 2, id: 30, qtd: 3 });
		expect(sqls[1].sql).toMatch(/^UPDATE teste_principal\.lotes_series_comp_lote SET QTDE_SEPARADA = 0/);
		expect(sqls[2].sql).toMatch(/^INSERT INTO teste_principal\.lotes_series_lote/);
		expect(sqls[2].r).toMatchObject({ lote: 4, item: 1, id: 50, qtd: 2 });
	});
});
