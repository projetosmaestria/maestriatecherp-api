/*
 * Consultas que exibem itens de mvto_produtos (detalhe/prévia da nota, Mais ações de clientes, fornecedores e produtos,
 * histórico do orçamento de compra, prévia da solicitação), sem banco. mvto_produtos.QUANTIDADE está na unidade BASE
 * (quantidade do documento × FATOR_QTDE) e VALOR_UNITARIO por unidade base; a sigla gravada (UNIDADE) é a do documento.
 * As consultas passam a exibir a quantidade e o unitário do documento com a sigla do documento e, ao lado, a quantidade
 * na unidade base com a sigla dela. Somas de vários movimentos ficam na unidade base, com a sigla da base.
 * Caso da base de testes (lido, nunca gravado): movimento 408701 (produto 5722, nota de entrada de 20 UND × 6,25 = 125 M2,
 * VALOR_UNITARIO 205,4992 por M2 = 1.284,37 por UND). Antes: "125 UND × R$ 205,50".
 * Rodar: npx jest test/estoque/consultas_unidade_documento
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: () => true, verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));
jest.mock('../../controllers/compra/orcamento_compra_regras', () => ({ visibilidade: jest.fn(async () => ''), ehPedido: () => false, TIPOS: {} }));

const unidades = require('../../services/estoque/unidades');
const principal = require('../../databases/sq_principal');
const publico = require('../../databases/sq_publico');

const res = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};

// Linha do 408701 como o MySQL devolve as expressões novas (valores medidos na engepad)
const ITEM_408701 = { quantidade: '20.00000000000', unidade: 'UND', unitario: '1284.37000000000000', fator: '6.2500000', quantidade_base: '125.0000000', unidade_base: 'M2' };

describe('expressões SQL de services/estoque/unidades', () => {
	test('colunasItem: quantidade = QUANTIDADE / fator, unitário = VALOR_UNITARIO × fator, base ao lado', () => {
		const sql = unidades.sql.colunasItem('m');
		expect(sql).toContain('(m.QUANTIDADE / IFNULL(NULLIF(m.FATOR_QTDE, 0), 1)) quantidade');
		expect(sql).toContain('(m.VALOR_UNITARIO * IFNULL(NULLIF(m.FATOR_QTDE, 0), 1)) unitario');
		expect(sql).toContain('m.QUANTIDADE quantidade_base');
		expect(sql).toContain('TRIM(m.UNIDADE) unidade');
		expect(sql).not.toMatch(/QUANTIDADE \* /);
		expect(unidades.sql.colunasItem('m', { unitario: 'valor_unitario' })).toContain(') valor_unitario');
	});
	test('siglaBase: unidade de fator 1 do produto no banco público da empresa', () => {
		const sql = unidades.sql.siglaBase('m.PRODUTO');
		expect(sql).toContain('`teste_publico`.unid_prod ub');
		expect(sql).toContain('ub.PRODUTO = m.PRODUTO');
		expect(sql).toMatch(/ORDER BY ABS\(.*- 1\) < 0\.0000001 DESC, ub\.ITEM LIMIT 1/);
	});
	test('camposItem: números do item e unidade base (sem ela, a do documento)', () => {
		expect(unidades.camposItem(ITEM_408701)).toEqual({ quantidade: 20, unidade: 'UND', fator: 6.25, quantidade_base: 125, unidade_base: 'M2' });
		expect(unidades.camposItem({ quantidade: '3', unidade: 'M2 ', fator: '0', quantidade_base: '3' })).toEqual({ quantidade: 3, unidade: 'M2', fator: 1, quantidade_base: 3, unidade_base: 'M2' });
	});
});

describe('Mais ações do cliente: produtos comprados', () => {
	const acoes = require('../../controllers/geral/cliente_acoes');
	const req = (agrupar) => ({ params: { id: 10 }, query: { agrupar, tipo: 'produtos' }, supervisor: 'S', userId: 1 });
	let sqls;
	beforeEach(() => {
		sqls = [];
		publico.query.mockImplementation(async (sql) => {
			sqls.push(sql);
			if (/FROM cad_clie WHERE CODIGO/.test(sql)) return [{ codigo: 10, vendedor: 1 }];
			if (/SELECT COUNT\(/.test(sql)) return [{ total: 1 }];
			if (/GROUP BY m\.PRODUTO/.test(sql)) return [{ codigo: 5722, descricao: 'CHAPA', unidade: 'M2', compras: 2, quantidade: '180.0000000', valor: '36990', ultima: '2026-10-05', ultimo_preco: '205.4992000' }];
			return [{ codigo: 5722, descricao: 'CHAPA', ...ITEM_408701, desconto: '0', valor: '25687.4', data: '2026-10-05', nota_codigo: 34659, nota: 1 }];
		});
	});
	test('lista por nota: 20 UND × 1.284,37 e 125 M2 na base', async () => {
		const r = res();
		await acoes.compras(req('0'), r);
		expect(r.statusCode).toBe(200);
		const sql = sqls.find((s) => /ORDER BY m\.DATA_MVTO DESC, nf\.CODIGO DESC LIMIT/.test(s));
		expect(sql).toContain('(m.QUANTIDADE / IFNULL(NULLIF(m.FATOR_QTDE, 0), 1)) quantidade');
		expect(r.corpo.data[0]).toMatchObject({ quantidade: 20, unidade: 'UND', unitario: 1284.37, quantidade_base: 125, unidade_base: 'M2', fator: 6.25 });
	});
	test('agrupado por produto: soma na unidade base com a sigla da base (não a sigla de uma das notas)', async () => {
		const r = res();
		await acoes.compras(req('1'), r);
		const sql = sqls.find((s) => /GROUP BY m\.PRODUTO/.test(s));
		expect(sql).toContain('SUM(m.QUANTIDADE) quantidade');
		expect(sql).not.toContain('MAX(m.UNIDADE)');
		expect(sql).toContain('unid_prod ub');
		expect(r.corpo.data[0]).toMatchObject({ quantidade: 180, unidade: 'M2', ultimo_preco: 205.4992 });
	});
});

describe('Análise de compras (orçamento de compra): última compra e giro na unidade do item', () => {
	const orcamento = require('../../controllers/compra/orcamento_compra');
	const compra = (extra = {}) => ({
		produto: 5722, nota_codigo: 34659, numero_nf: '1', pedido: 0, data: '2026-10-05', fornecedor_codigo: 7, fornecedor_nome: 'FORNECEDOR',
		...ITEM_408701, unitario_base: '205.4992000', desconto: '0', total: '25687.4', ...extra,
	});
	const responder = (item) => principal.query.mockImplementation(async (sql) => {
		if (/FROM `?teste_principal`?\.cad_comp c/.test(sql)) return [{ codigo: 11904, fornecedor_codigo: 7, situacao: 'EA', total_produtos: 25687.4, total_geral: 25687.4 }];
		if (/FROM `?teste_principal`?\.pro_comp p/.test(sql)) return [{ orcamento: 11904, sequencia: 1, produto_codigo: 5722, descricao: 'CHAPA', ...item }];
		if (/FROM `?teste_principal`?\.mvto_produtos m/.test(sql)) {
			expect(sql).toContain('(m.QUANTIDADE / IFNULL(NULLIF(m.FATOR_QTDE, 0), 1)) quantidade');
			expect(sql).toContain('m.VALOR_UNITARIO AS unitario_base');
			return [compra()];
		}
		return [];
	});
	const analisar = async () => {
		const r = res();
		await orcamento.analise({ query: { codigos: '11904' }, userId: 1 }, r);
		expect(r.statusCode).toBe(200);
		return r.corpo.data[0].itens[0];
	};
	test('item em UND (fator 6,25) × nota em UND: preço igual, variação 0 (antes: R$ 205,50 e +525%)', async () => {
		responder({ unidade: 'UND', quantidade: 20, unitario: 1284.37, desconto: 0, fator: 6.25 });
		const i = await analisar();
		expect(i.ultima_compra).toMatchObject({ unitario: 1284.37, quantidade_nota: 20, unidade_nota: 'UND', variacao_preco: 0 });
		expect(i.giro.quantidades).toEqual([20]);
	});
	test('item em M2 (fator 1) × nota em UND: preço e quantidade convertidos para M2', async () => {
		responder({ unidade: 'M2', quantidade: 125, unitario: 205.4992, desconto: 0, fator: 1 });
		const i = await analisar();
		expect(i.ultima_compra.unitario).toBeCloseTo(205.4992, 4);
		expect(i.ultima_compra.variacao_preco).toBe(0);
		expect(i.giro.quantidades).toEqual([125]);
	});
	test('item antigo com a sigla UND e fator 1 gravado: usa os valores da nota pela sigla', async () => {
		responder({ unidade: 'UND', quantidade: 20, unitario: 1284.37, desconto: 0, fator: 1 });
		const i = await analisar();
		expect(i.ultima_compra.unitario).toBe(1284.37);
		expect(i.giro.quantidades).toEqual([20]);
	});
});
