/*
 * Relatório de recebimentos (GET /relatorio_recebimentos, controllers/financeiro/relatorio_recebimentos.js), sem banco:
 * permissão 375.01, situações (normal e "Posição em"), filtros da tela na consulta, planos fora do resultado, clientes
 * com vencidos, empresa não liberada, juros e multa pelo serviço único (em aberto) ou gravados (recebido), rateio na
 * proporção, sintético com participação, analítico com subtotais e busca.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), escape: (v) => `'${String(v).replace(/'/g, "''")}'` }));
jest.mock('../../utils/helper.util', () => ({ ehSupervisor: (s) => s === 'S', verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => false) }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => ({ permitido: true, todos: true })),
	condicaoAcesso: jest.fn(() => ''),
}));
jest.mock('../../services/financeiro/baixa/juros', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/juros');
	return { ...real, regras: jest.fn(async () => new Map([[1, { juros: 1, multa: 2, carencia: 0, tipo_juros: 'S', uteis: 'N' }]])) };
});
jest.mock('../../controllers/financeiro/relatorio_recebimentos_filtros', () => {
	const real = jest.requireActual('../../controllers/financeiro/relatorio_recebimentos_filtros');
	return { ...real, campos: () => ({ valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'numero', sql: 'ct_receb.VALOR' } }), permitido: async () => () => true };
});
const db = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const rr = require('../../controllers/financeiro/relatorio_recebimentos');

const { contexto, condicoes, montarTitulo, aplicarRateio, cache } = rr._interno;
const semEspacos = (s) => String(s).replace(/\s+/g, ' ').trim();

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

const base = (o) => ({
	codigo: 1, filial: 1, documento: 'NF 10', parcela: 1, cliente: 10, cliente_razao: 'Ana Comércio Ltda', cliente_fantasia: 'Loja da Ana',
	cliente_documento: '', cel: '(00)0000-0000', fone_com: '(11) 3333-4444', fone_res: '', cliente_email: '', cliente_credito: 0,
	vendedor: 0, tipo_recebimento: 1, tipo_recebimento_nome: 'Boleto', plano_financeiro: 5, plano_financeiro_nome: 'Vendas',
	centro_custo: 0, projeto: 0, atividade: 0, empresa_nome: 'Matriz', data_lancamento: '2026-01-01', vencimento: '2026-01-10',
	data_pagamento: null, valor: '1000', desconto: '0', acrescimo: '0', juros_gravado: '0', multa_gravada: '0', valor_pago: '0', ...o,
});

const LINHAS = [
	base({}),
	base({ codigo: 2, documento: 'NF 11', vencimento: '2026-02-10', valor: '500' }),
	base({ codigo: 3, cliente: 20, cliente_razao: 'Bruno Silva', cliente_fantasia: '', documento: 'NF 12', valor: '300',
		data_pagamento: '2026-01-20', valor_pago: '310', juros_gravado: '6', multa_gravada: '4' }),
];

function mockBanco(linhas = LINHAS, rateio = []) {
	db.query.mockImplementation(async (sql) => {
		const s = semEspacos(sql);
		if (s.includes('FROM teste_principal.parametros')) return [{ v: 'R' }];
		if (s.includes('ct_rateio ra ')) return rateio;
		return linhas.map((l) => ({ ...l }));
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	cache.clear();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.permitidas.mockResolvedValue(null);
	mockBanco();
});

describe('contexto', () => {
	test('sem 375.01 responde 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const ctx = await contexto({ userId: 5, query: {} });
		expect(ctx.erro.status).toBe(403);
		expect(ctx.erro.corpo.message).toContain('375 - Relatório de recebimentos');
	});

	test('padrões: sintético, por cliente, só pendentes', async () => {
		const ctx = await contexto({ userId: 1, query: {} });
		expect(ctx.tipo).toBe('sintetico');
		expect(ctx.agrupar).toBe('cliente');
		expect(ctx.situacoes).toEqual(['pendentes']);
	});

	test('sem situação, datas invertidas ou empresa não liberada', async () => {
		expect((await contexto({ userId: 1, query: { situacoes: '' } })).erro.status).toBe(422);
		expect((await contexto({ userId: 1, query: { data_inicial: '2026-05-10', data_final: '2026-05-01' } })).erro.status).toBe(422);
		filiais.permitidas.mockResolvedValue([1]);
		expect((await contexto({ userId: 1, query: { filial: '2' } })).erro.status).toBe(403);
		expect((await contexto({ userId: 1, query: { filial: '1' } })).filiais).toEqual([1]);
	});

	test('filtro avançado inválido responde 422', async () => {
		const ctx = await contexto({ userId: 1, query: { avancado: '{"tipo":"grupo","operador":"e","itens":[{"campo":"xyz","operador":"igual","valor":"1"}]}' } });
		expect(ctx.erro.status).toBe(422);
	});
});

describe('condições', () => {
	test('pendentes: sem recebimento e fora de perdido, caução e cartório; planos fora do resultado ficam de fora', async () => {
		const { cond } = condicoes(await contexto({ userId: 1, query: {} }));
		const s = semEspacos(cond.join(' AND '));
		expect(s).toContain('IFNULL(ct_receb.VALOR_PAGO, 0) = 0');
		expect(s).toContain('ct_receb.INADIMPLENCIA IS NULL');
		expect(s).toContain("(pfp.CODIGO IS NULL OR pfp.TOTAL_RESULT = 'S')");
		expect(s).toContain('IFNULL(ct_receb.AGRUP_DESTINO, 0) = 0');
	});

	test('posição em: lançados até a data e situação naquele dia', async () => {
		const { cond, repl } = condicoes(await contexto({ userId: 1, query: { posicao: '2026-01-15', situacoes: 'recebidos' } }));
		const s = semEspacos(cond.join(' AND '));
		expect(repl.posicao).toBe('2026-01-15');
		expect(s).toContain('ct_receb.DATA_LANCAMENTO <= :posicao');
		expect(s).toContain('ct_receb.DATA_PGTO <= :posicao');
	});

	test('vencidos, cliente, conta de desconto, empresas e período', async () => {
		filiais.permitidas.mockResolvedValue([1, 3]);
		const ctx = await contexto({ userId: 1, query: { vencidos: 'desconsiderar', cliente: '10', agrupar: 'conta_desconto', fora_resultado: 'S', tipo_data: 'recebimento', data_inicial: '2026-01-01', data_final: '2026-01-31' } });
		const { cond, repl } = condicoes(ctx);
		const s = semEspacos(cond.join(' AND '));
		expect(s).toContain('ct_receb.CLIENTE NOT IN (SELECT x.CLIENTE');
		expect(s).toContain('ct_receb.CLIENTE = :cliente');
		expect(s).toContain("(ct_receb.DATA_DESCONTO > '1900-01-01')");
		expect(s).toContain('ct_receb.FILIAL IN (1,3)');
		expect(s).not.toContain('TOTAL_RESULT');
		expect(repl).toMatchObject({ cliente: 10, ini: '2026-01-01', fim: '2026-01-31' });
	});
});

describe('títulos', () => {
	test('em aberto: juros e multa pelo serviço até a data; telefone de preenchimento ignorado', async () => {
		const ctx = await contexto({ userId: 1, query: {} });
		const regras = new Map([[1, { juros: 1, multa: 2, carencia: 0 }]]);
		const t = montarTitulo(base({}), ctx, regras, '2026-01-20');
		expect(t.dias_atraso).toBe(10);
		expect(t.juros).toBe(100);
		expect(t.multa).toBe(20);
		expect(t.total_atualizado).toBe(1120);
		expect(t.cliente_telefone).toBe('(11) 3333-4444');
		expect(t.cliente_nome).toBe('Ana Comércio Ltda');
		expect(t.cliente_sub).toBe('Loja da Ana');
	});

	test('recebido: juros e multa gravados; na posição anterior ao recebimento volta a ficar em aberto', async () => {
		const ctx = await contexto({ userId: 1, query: {} });
		const t = montarTitulo(LINHAS[2], ctx, new Map(), '2026-12-11');
		expect(t.situacao).toBe('recebido');
		expect(t.juros).toBe(6);
		expect(t.multa).toBe(4);
		const ctxPos = await contexto({ userId: 1, query: { posicao: '2026-01-15', situacoes: 'pendentes' } });
		const p = montarTitulo(LINHAS[2], ctxPos, new Map(), '2026-01-15');
		expect(p.situacao).toBe('pendente');
		expect(p.valor_pago).toBe(0);
	});

	test('rateio: título dividido na proporção das linhas', async () => {
		const ctx = await contexto({ userId: 1, query: {} });
		const t = montarTitulo(base({}), ctx, new Map(), '2026-01-05');
		mockBanco(LINHAS, [
			{ titulo: 1, plano: 7, centro: 2, projeto: 0, atividade: 0, valor: 600, percentual: 60, plano_nome: 'Serviços', centro_nome: 'Comercial' },
			{ titulo: 1, plano: 8, centro: 3, projeto: 0, atividade: 0, valor: 400, percentual: 40, plano_nome: 'Produtos', centro_nome: 'Fábrica' },
		]);
		const partes = await aplicarRateio([t]);
		expect(partes).toHaveLength(2);
		expect(partes.map((p) => p.valor)).toEqual([600, 400]);
		expect(partes.map((p) => p.centro_custo_nome)).toEqual(['Comercial', 'Fábrica']);
	});
});

describe('listar', () => {
	test('sintético por cliente com participação e gráfico', async () => {
		const res = resposta();
		await rr.listar({ userId: 1, query: { situacoes: 'recebidos,pendentes' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(2);
		expect(res.corpo.data.map((g) => g.nome)).toEqual(['Ana Comércio Ltda', 'Bruno Silva']);
		expect(res.corpo.data[0].titulos).toBe(2);
		expect(res.corpo.resumo.valor).toBe(1800);
		const soma = res.corpo.data.reduce((s, g) => s + g.participacao, 0);
		expect(Math.round(soma)).toBe(100);
		expect(res.corpo.grafico.length).toBe(2);
	});

	test('analítico: títulos na ordem dos grupos, com os subtotais da página', async () => {
		const res = resposta();
		await rr.listar({ userId: 1, query: { tipo: 'analitico', situacoes: 'recebidos,pendentes', ordem: 'valor', direcao: 'desc' } }, res);
		expect(res.corpo.data.map((t) => t.codigo)).toEqual([1, 2, 3]);
		expect(Object.keys(res.corpo.subtotais).sort()).toEqual(['10', '20']);
		expect(res.corpo.subtotais['10'].valor).toBe(1500);
	});

	test('busca pelo nome ou documento; por vencimento os grupos seguem a data', async () => {
		const res = resposta();
		await rr.listar({ userId: 1, query: { tipo: 'analitico', situacoes: 'recebidos,pendentes', texto: 'bruno' } }, res);
		expect(res.corpo.data.map((t) => t.codigo)).toEqual([3]);
		const r2 = resposta();
		await rr.listar({ userId: 1, query: { agrupar: 'vencimento', situacoes: 'recebidos,pendentes' } }, r2);
		expect(r2.corpo.data.map((g) => g.chave)).toEqual(['2026-01-10', '2026-02-10']);
	});

	test('acima do limite de títulos responde 422', async () => {
		db.query.mockImplementation(async (sql) => (semEspacos(sql).includes('parametros') ? [{ v: 'R' }] : { length: 200001, map: () => [] }));
		const res = resposta();
		await rr.listar({ userId: 1, query: {} }, res);
		expect(res.statusCode).toBe(422);
	});
});
