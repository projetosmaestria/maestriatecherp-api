process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'demo';

const mockPermissao = jest.fn();
const mockVisibilidade = jest.fn();
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: (...a) => mockPermissao(...a) }));
jest.mock('../../utils/filiais_usuario', () => ({ ...jest.requireActual('../../utils/filiais_usuario'), condicao: (...a) => mockVisibilidade(...a), permitidas: async () => [1] }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ ...jest.requireActual('../../utils/fornecedor_colaborador'), condicao: async () => ' AND c.FORNECEDOR IN (7)' }));

const fontes = require('../../services/relatorios/fontes');
const { validar } = require('../../services/relatorios/definicao');

const pedidos = fontes.obter('pedidos_compra');
const itens = fontes.obter('pedidos_compra_itens');
const req = { userId: 4 };

beforeEach(() => { mockPermissao.mockReset().mockResolvedValue(true); mockVisibilidade.mockReset().mockResolvedValue(' AND c.FILIAL IN (1)'); });

describe.each([['pedidos', pedidos], ['itens', itens]])('compras no gerador: %s', (_, fonte) => {
	test('exige a 028.01', async () => {
		mockPermissao.mockResolvedValue(false);
		const r = await fonte.acesso(req);
		expect(r.permissao).toBe('028.01');
		expect(r.negado).toContain('028 - Pedidos');
		expect(r.onde).toBeUndefined();
	});
	test('só pedidos, das empresas e dos fornecedores do colaborador', async () => {
		const onde = (await fonte.acesso(req)).onde.join(' AND ');
		expect(onde).toContain("c.SITUACAO IN ('AI', 'AP', 'FP', 'FI', 'BM')");
		expect(onde).toContain('(c.FILIAL IN (1) AND c.FORNECEDOR IN (7))');
	});
	test('cancelados só quando o relatório pede', () => {
		expect(fonte.condicoes()).toEqual(["c.SITUACAO <> 'CA'"]);
		expect(fonte.condicoes({ incluir_cancelados: 'S' })).toEqual([]);
	});
});

describe('itens de pedidos de compra', () => {
	test('saldo só de pedido em andamento e nunca negativo', () => {
		const { saldo } = itens.campos();
		expect(saldo.sql).toContain("c.SITUACAO IN ('AI', 'AP', 'FP')");
		expect(saldo.sql).toContain('GREATEST(it.QUANTIDADE - it.QTDE_MOV, 0)');
	});
	test('custos do produto pedem a 009.11; o preço de compra, não', () => {
		const c = itens.campos();
		expect([c.custo_medio.permissao, c.ult_custo.permissao]).toEqual(['009.11', '009.11']);
		expect(c.unitario.permissao).toBeUndefined();
	});
	test('não oferece o total do pedido, que se repetiria em cada item', () => {
		expect(itens.campos().total_geral).toBeUndefined();
	});
	test('o filtro de produto olha o próprio item', () => {
		const v = validar({ periodo: { data: 'data_pedido', tipo: 'mes_atual' }, colunas: ['produto'], filtro: { op: 'E', itens: [{ campo: 'produto', operador: 'em', valor: [5] }] } }, itens, { hoje: '2026-12-24' });
		expect(v.compilado.sql).toContain('it.PRODUTO');
		expect(v.compilado.sql).not.toContain('EXISTS');
	});
});
