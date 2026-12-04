/*
 * Gerador de comissões, modo Pedidos (controllers/vendas/comissao_gerador_pedido.js): 403 sem 344.01, 422 do período e da
 * seleção, empresa não liberada (fora da consulta e 404 sem nenhum), devoluções do período com o parâmetro ligado,
 * simulação sem gravar, geração em segundo plano acima de 1.000, o "Recalcular" do Gerenciador indo pelo pedido quando a
 * comissão é sobre o pedido e o modo Faturamentos sem as notas de pedido. O motor é simulado (testes em comissao_motor_pedido.test.js).
 * Rodar: npx jest test/vendas/comissao_gerador_pedido.test.js
 */
const mockMemoria = { sqls: [], visiveis: [500, 501], total: 2, sobrePedido: 'S', devolucoes: 'S' };

function mockPrincipal(sql, r = {}) {
	mockMemoria.sqls.push({ sql, r });
	if (/SELECT COUNT\(\*\) AS quantidade, IFNULL\(SUM\(CO\.TOTAL_GERAL\)/.test(sql)) return [{ quantidade: mockMemoria.total, total: 5000 }];
	if (/SELECT COUNT\(\*\) AS quantidade/.test(sql)) return [{ quantidade: 1, total_nf: 100 }];
	if (/SELECT COUNT\(\*\) AS q FROM principal\.cad_orca/.test(sql)) return [{ q: mockMemoria.total }];
	if (/AS comissao_notas$/.test(sql.trim())) return [{ comissao: 120, comissao_notas: 110 }];
	if (/AS cliente_fantasia, CO\.TOTAL_GERAL/.test(sql)) {
		return [{ codigo: 500, filial: 1, situacao: 'FI', baixa: '2026-11-02', cliente: 77, cliente_nome: 'Cliente Fictício', cliente_fantasia: 'Fictício', total: 1000,
			vendedores: 'Ana', qtde_vendedores: 1, notas: '1 501', qtde_notas: 1, comissao: 50, comissao_notas: 50, pagas: 0 }];
	}
	if (/SELECT CO\.CODIGO AS codigo FROM principal\.cad_orca CO WHERE CO\.CODIGO IN/.test(sql)) return r.pedidas.filter((c) => mockMemoria.visiveis.includes(c)).map((codigo) => ({ codigo }));
	if (/SELECT CO\.CODIGO AS codigo FROM/.test(sql)) return mockMemoria.visiveis.map((codigo) => ({ codigo }));
	if (/SELECT DISTINCT N\.CODIGO AS nota, IF\(T\.TIPO = 'D'/.test(sql)) return [{ nota: 900, pedido: 500 }, { nota: 901, pedido: 0 }];
	if (/nome FROM principal\.empresas/.test(sql)) return [{ valor: 1, nome: 'Matriz Fictícia' }];
	if (/FROM publico\.cad_vend WHERE CODIGO IN/.test(sql)) return [{ codigo: 4, nome: 'Ana' }];
	return [];
}

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async (sql, o = {}) => mockPrincipal(sql, o.replacements)) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 77), concluir: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/comissao_motor/dados', () => ({
	CONDICAO_TRANSACAO: '(T.COMISSAO = \'S\')',
	contexto: jest.fn(async () => ({
		parametros: { TIPO_PGTO_COMIS: 'F', LIBER_COMIS: 'AF', COMISSAO_POR_FAIXA_DE_VALOR: 'N', COMIS_ORC: mockMemoria.sobrePedido, COMISSAO_PEDIDO_FATURAMENTO: mockMemoria.devolucoes },
		catalogo: { regras: [{}] },
	})),
}));
jest.mock('../../services/vendas/comissao_motor', () => ({ gerar: jest.fn(async () => ({ notas: [], resumo: {} })) }));
jest.mock('../../services/vendas/comissao_motor/pedido', () => ({
	AVISOS: { vendedor_zero: 'Vendedor 0 corrigido.' },
	listarDevolucoes: jest.fn(async () => [{ codigo: 950 }]),
	gerarPedidos: jest.fn(async ({ pedidos, devolucoes, simular }) => ({
		pedidos: pedidos.map((pedido) => ({
			pedido, filial: 1, cliente: 77, cliente_nome: 'Cliente Fictício', data_baixa: '2026-11-02', situacao: simular ? 'simulada' : 'gerada', motivo: '', avisos: ['vendedor_zero'],
			vendedores: [{ vendedor: 4, atual: { linhas: 2, base: 1000, comissao: 50 }, novo: { linhas: 2, base: 1000, comissao: 60 } }],
			notas: [{ nota: 900, numero: '1-000000501', situacao: simular ? 'simulada' : 'gerada',
				vendedores: [{ vendedor: 4, atual: { linhas: 1, base: 1000, comissao: 50 }, novo: { linhas: 1, base: 1000, comissao: 60 } }] }],
		})),
		devolucoes: devolucoes.length ? { notas: [], resumo: { total: devolucoes.length } } : null,
		resumo: { total: pedidos.length, situacoes: { [simular ? 'simulada' : 'gerada']: pedidos.length }, notas: pedidos.length, devolucoes: devolucoes.length,
			comissao_atual: 50 * pedidos.length, comissao_nova: 60 * pedidos.length, diferenca: 10 * pedidos.length, pedido_atual: 50, pedido_novo: 60 },
	})),
}));
jest.mock('../../controllers/vendas/comissao_gerenciador_filtros', () => ({ empresasComNome: jest.fn(async () => [{ valor: 1, texto: '1 - Matriz', nome: 'Matriz Fictícia' }]) }));

const helper = require('../../utils/helper.util');
const notificacao = require('../../utils/notificacao');
const motorPedido = require('../../services/vendas/comissao_motor/pedido');
const motor = require('../../services/vendas/comissao_motor');
const ctrl = require('../../controllers/vendas/comissao_gerador_pedido');
const faturamentos = require('../../controllers/vendas/comissao_gerador');

function chamar(fn, req) {
	return new Promise((resolve) => {
		const res = { statusCode: 200, headersSent: false, status(c) { this.statusCode = c; return this; }, json(d) { this.headersSent = true; resolve({ status: this.statusCode, dados: d }); } };
		fn({ userId: 1, query: {}, body: {}, ...req }, res);
	});
}
const PERIODO = { data_inicial: '2026-11-01', data_final: '2026-11-30' };

beforeEach(() => {
	mockMemoria.sqls = []; mockMemoria.visiveis = [500, 501]; mockMemoria.total = 2; mockMemoria.sobrePedido = 'S'; mockMemoria.devolucoes = 'S';
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
});

describe('listagem de pedidos', () => {
	test('403 sem a permissão 344.01, com o caminho', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const r = await chamar(ctrl.index, { query: PERIODO });
		expect(r.status).toBe(403);
		expect(r.dados.message).toMatch(/344\.01/);
	});

	test('422 sem período, com período invertido ou acima de um ano', async () => {
		expect((await chamar(ctrl.index, { query: {} })).status).toBe(422);
		expect((await chamar(ctrl.index, { query: { data_inicial: '2026-11-30', data_final: '2026-11-01' } })).status).toBe(422);
		expect((await chamar(ctrl.index, { query: { data_inicial: '2025-01-01', data_final: '2026-11-01' } })).status).toBe(422);
	});

	test('pedidos AP/AI/FP/FI/BM pela data de baixa, só empresas liberadas, com devoluções do período e totais', async () => {
		const r = await chamar(ctrl.index, { query: { ...PERIODO, vendedor: 4, comissao: 'paga' } });
		expect(r.status).toBe(200);
		expect(r.dados.total).toBe(2);
		expect(r.dados.devolucoes).toBe(1);
		expect(r.dados.totais).toMatchObject({ comissao: 120, comissao_notas: 110 });
		expect(r.dados.data[0]).toMatchObject({ pedido: 500, situacao_texto: 'Faturado', empresa: 'Matriz Fictícia', comissao: 50 });
		const sql = mockMemoria.sqls.find((x) => /AS cliente_fantasia, CO\.TOTAL_GERAL/.test(x.sql));
		expect(sql.sql).toMatch(/CO\.SITUACAO IN \(:situacoes\)/);
		expect(sql.sql).toMatch(/CO\.FILIAL IN \(1\)/);
		expect(sql.sql).toMatch(/VO\.VENDEDOR = :vendedor/);
		expect(sql.r.situacoes).toEqual(['AP', 'AI', 'FP', 'FI', 'BM']);
		expect(motorPedido.listarDevolucoes).toHaveBeenCalledWith(expect.objectContaining({ inicio: '2026-11-01', fim: '2026-11-30', vendedor: 4, filiais: [1] }));
	});

	test('sem o parâmetro de devoluções, não conta devoluções', async () => {
		mockMemoria.devolucoes = 'N';
		const r = await chamar(ctrl.index, { query: PERIODO });
		expect(r.dados.devolucoes).toBe(0);
		expect(motorPedido.listarDevolucoes).not.toHaveBeenCalled();
	});
});

describe('simular e gerar', () => {
	test('simula os pedidos marcados visíveis, sem gravar, com a comissão a pagar por vendedor e os avisos', async () => {
		const r = await chamar(ctrl.simular, { body: { pedidos: [500, 999] } });
		expect(r.status).toBe(200);
		expect(motorPedido.gerarPedidos).toHaveBeenCalledWith(expect.objectContaining({ pedidos: [500], devolucoes: [], simular: true }));
		expect(r.dados.modo).toBe('pedidos');
		expect(r.dados.pedidos[0]).toMatchObject({ pedido: 500, mudou: true, diferenca: 10, avisos: ['Vendedor 0 corrigido.'] });
		expect(r.dados.pedidos[0].vendedores[0]).toMatchObject({ nome: 'Ana', diferenca: 10 });
		expect(r.dados.resumo).toMatchObject({ total: 1, com_diferenca: 1 });
	});

	test('404 quando nenhum pedido marcado é de empresa liberada; 422 sem seleção', async () => {
		expect((await chamar(ctrl.simular, { body: { pedidos: [999] } })).status).toBe(404);
		expect((await chamar(ctrl.simular, { body: { pedidos: 'x' } })).status).toBe(422);
	});

	test('pelos filtros: os pedidos filtrados e as devoluções do período', async () => {
		await chamar(ctrl.simular, { body: { filtros: PERIODO } });
		expect(motorPedido.gerarPedidos).toHaveBeenCalledWith(expect.objectContaining({ pedidos: [500, 501], devolucoes: [950], simular: true }));
	});

	test('422 quando os filtros passam do limite', async () => {
		mockMemoria.total = 3001;
		expect((await chamar(ctrl.simular, { body: { filtros: PERIODO } })).status).toBe(422);
	});

	test('gera na hora até 1.000 e grava com o usuário (auditoria no motor)', async () => {
		const r = await chamar(ctrl.gerar, { body: { pedidos: [500, 501], vendedor: 4 } });
		expect(r.status).toBe(200);
		expect(motorPedido.gerarPedidos).toHaveBeenCalledWith(expect.objectContaining({ pedidos: [500, 501], vendedor: 4, req: expect.any(Object) }));
		expect(r.dados.message).toMatch(/2 gerado/);
	});

	test('acima de 1.000 vai para segundo plano (202) e avisa pelo sino', async () => {
		mockMemoria.total = 1500;
		mockMemoria.visiveis = Array.from({ length: 1500 }, (_, i) => i + 1);
		const r = await chamar(ctrl.gerar, { body: { filtros: PERIODO } });
		expect(r.status).toBe(202);
		expect(notificacao.criar).toHaveBeenCalled();
		await new Promise((ok) => setImmediate(ok));
		await new Promise((ok) => setImmediate(ok));
		expect(notificacao.concluir).toHaveBeenCalledWith(77, expect.objectContaining({ situacao: 'C' }));
	});
});

describe('com a comissão sobre o pedido', () => {
	test('"Recalcular" do Gerenciador: nota de pedido recalcula pelo pedido e a sem pedido pelo faturamento', async () => {
		const r = await chamar(faturamentos.simular, { body: { comissoes: [1, 2] } });
		expect(r.status).toBe(200);
		expect(r.dados.modo).toBe('pedidos');
		expect(motorPedido.gerarPedidos).toHaveBeenCalledWith(expect.objectContaining({ pedidos: [500], devolucoes: [901], simular: true }));
		expect(motor.gerar).not.toHaveBeenCalled();
	});

	test('modo Faturamentos lista só notas sem pedido e devoluções', async () => {
		await chamar(faturamentos.index, { query: { ...PERIODO, somente_total: 1 } });
		expect(mockMemoria.sqls.some((x) => /NOT EXISTS \(SELECT 1 FROM principal\.pedidos_nf PN WHERE PN\.NF = N\.CODIGO AND PN\.COMP_VEND = 'V'\)/.test(x.sql))).toBe(true);
	});

	test('com a comissão sobre o faturamento, nada muda no modo Faturamentos', async () => {
		mockMemoria.sobrePedido = 'N';
		await chamar(faturamentos.index, { query: { ...PERIODO, somente_total: 1 } });
		expect(mockMemoria.sqls.some((x) => /pedidos_nf/.test(x.sql))).toBe(false);
	});
});
