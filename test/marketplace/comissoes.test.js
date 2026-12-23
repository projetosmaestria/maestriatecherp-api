/*
 * Conciliação marketplace: conferência das tarifas do relatório com a comissão do pedido (parâmetro
 * REGRAS_COMISSAO_MARKETPLACE) e histórico da venda e do lote. Sem banco.
 * Rodar: npx jest test/marketplace/comissoes
 */
jest.mock('../../services/financeiro/baixa', () => {
	class ErroBaixa extends Error {}
	return { ErroBaixa, banco: { consultar: jest.fn(), PRI: () => 'dp_principal', agora: () => ({ data: '2026-12-22' }) } };
});
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => Number(v) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn() }));
jest.mock('../../controllers/geral/log_alteracao', () => ({ historicoAgrupado: jest.fn(async (req, res) => res.json({ total: 0, data: [] })) }));
jest.mock('../../services/marketplace/mercado_livre', () => {
	class ErroConciliacao extends Error {}
	class ErroConta extends Error {}
	return { contas: { obter: jest.fn(), ErroConta }, conciliacao: { rastroDaVenda: jest.fn(), lerLote: jest.fn(), ErroConciliacao } };
});

const b = require('../../services/financeiro/baixa').banco;
const { colunasExistentes } = require('../../utils/parametros_cliente');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const log = require('../../controllers/geral/log_alteracao');
const ml = require('../../services/marketplace/mercado_livre');
const c = require('../../services/marketplace/mercado_livre/comissoes');
const controller = require('../../controllers/financeiro/conciliacao_marketplace_conciliacao');

const venda = (extra = {}) => ({ chave: '1', situacao: 'CONCILIAVEL', pedido: { id: 10 }, despesas: { comissao: 24, frete: 18.9, parcelamento: 0, impostos: 0 }, ...extra });
beforeEach(() => jest.clearAllMocks());

describe('comparar', () => {
	test('valores iguais: confere', () => {
		expect(c.comparar(venda(), { PRODUTO: 24, FRETE: 18.9 }, 0.05)).toMatchObject({ difere: false, itens: [{ tipo: 'comissao', diferenca: 0 }, { tipo: 'frete', diferenca: 0 }] });
	});
	test('diferença acima da tolerância avisa; dentro dela, não', () => {
		expect(c.comparar(venda(), { PRODUTO: 23.95, FRETE: 18.9 }, 0.05).difere).toBe(false);
		const r = c.comparar(venda(), { PRODUTO: 23.94, FRETE: 18.9 }, 0.05);
		expect(r.difere).toBe(true);
		expect(r.itens[0]).toMatchObject({ relatorio: 24, calculado: 23.94, diferenca: 0.06, difere: true, sem_lancamento: false });
	});
	test('sem a comissão lançada avisa, mesmo que o valor caiba na tolerância', () => {
		expect(c.comparar(venda({ despesas: { comissao: 0.03 } }), undefined, 0.05).itens[0]).toMatchObject({ sem_lancamento: true, difere: true });
	});
	test('só compara o tipo que veio no relatório; afiliados soma na comissão e as taxas da Shopee em tarifas', () => {
		expect(c.comparar(venda({ despesas: { comissao: 0, frete: 0 } }), { PRODUTO: 10 })).toBeNull();
		const r = c.comparar(venda({ despesas: { comissao: 10, afiliados: 2, parcelamento: 3, impostos: 1, cupom: 4 } }), { PRODUTO: 12, TARIFA: 4, CUPOM: 4 });
		expect(r).toMatchObject({ difere: false });
		expect(r.itens.map((i) => i.tipo)).toEqual(['comissao', 'tarifa', 'desconto']);
	});
	test('sem pedido, devolvida e ignorada não são conferidas', () => {
		expect(c.comparar(venda({ pedido: null }))).toBeNull();
		expect(c.comparar(venda({ situacao: 'DEVOLVIDA' }))).toBeNull();
		expect(c.comparar(venda({ situacao: 'IGNORADA' }))).toBeNull();
	});
});

describe('conferir', () => {
	test('base sem a coluna ou parâmetro N: nada é lido nem marcado', async () => {
		colunasExistentes.mockResolvedValue([]);
		const v = venda();
		expect(await c.conferir([v], 0)).toBe(false);
		expect(b.consultar).not.toHaveBeenCalled();
		colunasExistentes.mockResolvedValue([c.PARAMETRO]);
		b.consultar.mockResolvedValueOnce([{ valor: 'N' }]);
		expect(await c.conferir([v], 0)).toBe(false);
		expect(v.comissoes).toBeUndefined();
	});
	test('parâmetro S: marca as vendas com pedido', async () => {
		colunasExistentes.mockResolvedValue([c.PARAMETRO]);
		b.consultar.mockResolvedValueOnce([{ valor: 'S' }]).mockResolvedValueOnce([{ pedido: 10, tipo: 'PRODUTO', valor: '20.00' }]);
		const [a, sem] = [venda(), venda({ pedido: null })];
		expect(await c.conferir([a, sem], 0)).toBe(true);
		expect(a.comissoes.itens[0]).toMatchObject({ calculado: 20, diferenca: 4 });
		expect(sem.comissoes).toBeUndefined();
		expect(b.consultar.mock.calls[1][1]).toEqual({ ids: [10] });
	});
	test('base sem a tabela de comissões: segue sem a conferência', async () => {
		colunasExistentes.mockResolvedValue([c.PARAMETRO]);
		b.consultar.mockResolvedValueOnce([{ valor: 'S' }]).mockRejectedValueOnce(new Error("Table 'x.comissao_marketplace' doesn't exist"));
		expect(await c.conferir([venda()], 0)).toBe(false);
	});
});

describe('histórico', () => {
	const chamar = (fn, params) => {
		const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(x) { this.corpo = x; return this; } };
		return controller[fn]({ params: { id: '3', ...params }, query: {}, userId: 9 }, res).then(() => res);
	};
	beforeEach(() => {
		helper.verificarPermissao.mockResolvedValue(true);
		filiais.liberada.mockResolvedValue(true);
		ml.contas.obter.mockResolvedValue({ id: 3, empresa_id: 1 });
	});
	test('da venda: decisões pelo movimento ou pela chave exata, e os lotes', async () => {
		ml.conciliacao.rastroDaVenda.mockResolvedValue({ movimentos: [75], lotes: [4] });
		await chamar('historicoVenda', { venda: '2000101' });
		expect(log.historicoAgrupado.mock.calls[0][2]).toEqual([
			{ tabela: 'marketplace_movimento', parte: 'Decisão', ids: [75], resumos: ['(Venda 2000101)'] },
			{ tabela: 'conciliacao_financeiro_marketplace', parte: 'Lote', comCodigo: true, ids: [4] },
		]);
	});
	test('venda ou lote de outra conta: 404; empresa não liberada: 404; sem 465.01: 403', async () => {
		ml.conciliacao.rastroDaVenda.mockResolvedValue(null);
		expect((await chamar('historicoVenda', { venda: 'x' })).statusCode).toBe(404);
		ml.conciliacao.lerLote.mockResolvedValue({ id: 4, conta: 99 });
		expect((await chamar('historicoLote', { lote: '4' })).statusCode).toBe(404);
		filiais.liberada.mockResolvedValue(false);
		expect((await chamar('historicoLote', { lote: '4' })).statusCode).toBe(404);
		helper.verificarPermissao.mockResolvedValue(false);
		expect((await chamar('historicoLote', { lote: '4' })).statusCode).toBe(403);
		expect(log.historicoAgrupado).not.toHaveBeenCalled();
	});
});
