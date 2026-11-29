/*
 * Resumo de faturamentos (GET /resumo_faturamentos, controllers/vendas/resumo_faturamentos.js), sem banco:
 * permissão 342.01, período, empresa não liberada, filtros da tela na consulta (situação, NF-e, pessoa pelo cadastro
 * certo, produto nos agrupamentos da nota e do item), à vista/a prazo pela data da nota, sinal (só entradas = positivo),
 * primeiros N com o total geral de tudo, busca, ordem natural dos períodos e gráfico.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ ehSupervisor: (s) => s === 'S', verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null) }));
const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const rf = require('../../controllers/vendas/resumo_faturamentos');
const cat = require('../../controllers/vendas/resumo_faturamentos_filtros');

const { contexto, condicoes, sqlAgrupado, sqlGeral, ordenar, cache } = rf._interno;
const semEspacos = (s) => String(s).replace(/\s+/g, ' ').trim();

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

const LINHAS = [
	{ chave: '1', codigo: '1', nome: 'Ana', sub0: 'Cliente', notas: 4, produtos: '1000', desc_prod: '100', servicos: '200', desc_serv: '0', total: '1100', saidas: '1100', entradas: '0', ipi: '10', icms_st: '5' },
	{ chave: '2', codigo: '2', nome: 'Bruno', sub0: '', notas: 2, produtos: '500', desc_prod: '0', servicos: '0', desc_serv: '0', total: '500', saidas: '600', entradas: '100', ipi: '0', icms_st: '0' },
	{ chave: '3', codigo: '3', nome: 'Carla', sub0: null, notas: 1, produtos: '-100', desc_prod: '0', servicos: '0', desc_serv: '0', total: '-100', saidas: '0', entradas: '100', ipi: '0', icms_st: '0' },
];

function mockBanco(linhas = LINHAS, geral = { notas: 7, notas_saida: 6, notas_entrada: 2 }) {
	db.query.mockImplementation(async (sql) => {
		const s = semEspacos(sql);
		if (s.includes('AS notas_entrada') && !s.includes('GROUP BY')) return [geral];
		return linhas.map((l) => ({ ...l }));
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	cache.clear();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.permitidas.mockResolvedValue(null);
});

describe('contexto', () => {
	test('sem 342.01 responde 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const ctx = await contexto({ userId: 5, query: {} });
		expect(ctx.erro.status).toBe(403);
		expect(ctx.erro.corpo.message).toContain('342 - Relatório de resumo de faturamentos');
	});

	test('período invertido ou maior que dois anos responde 422', async () => {
		expect((await contexto({ userId: 1, query: { data_inicial: '2026-05-10', data_final: '2026-05-01' } })).erro.status).toBe(422);
		expect((await contexto({ userId: 1, query: { data_inicial: '2023-01-01', data_final: '2026-05-01' } })).erro.status).toBe(422);
	});

	test('empresa não liberada responde 403; sem filial usa as liberadas', async () => {
		filiais.permitidas.mockResolvedValue([1, 3]);
		expect((await contexto({ userId: 1, query: { filial: '2' } })).erro.status).toBe(403);
		const ctx = await contexto({ userId: 1, query: {} });
		expect(ctx.filiais).toEqual([1, 3]);
		expect(semEspacos(sqlGeral(ctx).sql)).toContain('nf.FILIAL IN (1,3)');
	});

	test('valores inválidos dos filtros são ignorados', async () => {
		const ctx = await contexto({ userId: 1, query: { transacoes: '1/10,x,2/5;DROP', series: '3,a', pessoa: 'X', ent_sai: 'Z', nfe: 'A,Q' } });
		expect(ctx.filtros.transacoes).toEqual(['1/10']);
		expect(ctx.filtros.series).toEqual([3]);
		expect(ctx.filtros.pessoa).toBe('');
		expect(ctx.filtros.ent_sai).toBe('');
		expect(ctx.filtros.nfe).toEqual(['A']);
		expect(ctx.agrupar).toBe('vendedor');
	});
});

describe('consulta', () => {
	test('normais: sem canceladas, P e T sempre e as situações marcadas da NF-e', async () => {
		const ctx = await contexto({ userId: 1, query: { nfe: 'A,R' } });
		const s = semEspacos(condicoes(ctx).cond.join(' AND '));
		expect(s).toContain("IFNULL(nf.CANCELADA, 'N') = 'N'");
		expect(s).toContain("IN ('P','T','A','R')");
		expect(s).not.toContain("'N','D'");
	});

	test('canceladas: só as canceladas, sem o filtro da NF-e', async () => {
		const ctx = await contexto({ userId: 1, query: { situacao: 'canceladas' } });
		const s = semEspacos(condicoes(ctx).cond.join(' AND '));
		expect(s).toContain("nf.CANCELADA = 'S'");
		expect(s).not.toContain('SITUACAO_NFE');
	});

	test('pessoa da nota de fornecedor vem do cadastro do fornecedor', async () => {
		const ctx = await contexto({ userId: 1, query: { pessoa: 'J' } });
		const { cond, repl } = condicoes(ctx);
		expect(cond.join(' ')).toContain("IF(nf.CLI_FOR = 'F', f.FIS_JUR, c.FIS_JUR) = :pessoa");
		expect(repl.pessoa).toBe('J');
	});

	test('produto: nos agrupamentos da nota, as notas que têm o produto; nos de item, só os itens dele', async () => {
		const nota = await contexto({ userId: 1, query: { produto: '15', agrupar: 'cliente_fornecedor' } });
		expect(semEspacos(sqlAgrupado(nota).sql)).toContain('EXISTS (SELECT 1 FROM teste_principal.mvto_produtos mx');
		expect(semEspacos(sqlAgrupado(nota).sql)).toContain('SUM(IF(t.ENT_SAI = \'E\', -(IFNULL(nf.TOTAL_PRODUTOS, 0))');
		const item = await contexto({ userId: 1, query: { produto: '15', agrupar: 'produto', colunas: 'nome,total,unidade' } });
		const s = semEspacos(sqlAgrupado(item).sql);
		expect(s).toContain('mp.PRODUTO = :produto');
		expect(s).toContain('LEFT JOIN teste_principal.mvto_tributos tt');
		expect(s).toContain("IF(mp.ENT_SAI = 'X', 0,");
		expect(s).not.toContain('AS unidade');
	});

	test('à vista / a prazo compara o vencimento com a data da nota (não com hoje) e usa o contas a pagar nas entradas', async () => {
		const ctx = await contexto({ userId: 1, query: { agrupar: 'a_vista_prazo' } });
		const s = semEspacos(sqlAgrupado(ctx).sql);
		expect(s).toContain('DATE_ADD(DATE(nf.DATA_SAIDA_ENTRADA), INTERVAL IFNULL(e.DIAS_VISTA, 0) DAY)');
		expect(s).toContain('teste_financeiro.ct_pagar');
		expect(s).not.toMatch(/CURDATE/i);
	});

	test('todos os agrupamentos montam a consulta', async () => {
		for (const agrupar of Object.keys(cat.AGRUPAMENTOS)) {
			const ctx = await contexto({ userId: 1, query: { agrupar } });
			expect(semEspacos(sqlAgrupado(ctx).sql)).toContain('GROUP BY');
		}
	});
});

describe('listar', () => {
	test('totais, % do total, ticket e ordem padrão pelo total', async () => {
		mockBanco();
		const res = resposta();
		await rf.listar({ userId: 1, query: {} }, res);
		expect(res.statusCode).toBe(200);
		const c = res.corpo;
		expect(c.data.map((l) => l.nome)).toEqual(['Ana', 'Bruno', 'Carla']);
		expect(c.resumo.total).toBe(1500);
		expect(c.resumo.notas).toBe(7);
		expect(c.resumo.ticket).toBeCloseTo(214.29, 2);
		expect(c.data[0].participacao).toBeCloseTo(73.33, 1);
		expect(c.data[0].sub).toBe('Cliente');
		expect(c.sinal).toBe('assinado');
	});

	test('só entradas no resultado: tudo positivo', async () => {
		mockBanco([{ chave: '9', codigo: '9', nome: 'Fornecedor X', notas: 2, produtos: '-300', desc_prod: '0', servicos: '0', desc_serv: '0', total: '-300', saidas: '0', entradas: '300' }], { notas: 2, notas_saida: 0, notas_entrada: 2 });
		const res = resposta();
		await rf.listar({ userId: 1, query: { ent_sai: 'E' } }, res);
		expect(res.corpo.sinal).toBe('so_entradas');
		expect(res.corpo.data[0].total).toBe(300);
		expect(res.corpo.data[0].entradas).toBe(300);
	});

	test('primeiros N: a grid mostra N linhas e o total geral continua de todas', async () => {
		mockBanco();
		const res = resposta();
		await rf.listar({ userId: 1, query: { primeiros: '1' } }, res);
		expect(res.corpo.data).toHaveLength(1);
		expect(res.corpo.total).toBe(1);
		expect(res.corpo.total_linhas).toBe(3);
		expect(res.corpo.resumo.total).toBe(1500);
		expect(res.corpo.mostrados.total).toBe(1100);
	});

	test('busca nas linhas e somente_total', async () => {
		mockBanco();
		const res = resposta();
		await rf.listar({ userId: 1, query: { texto: 'bru' } }, res);
		expect(res.corpo.data.map((l) => l.nome)).toEqual(['Bruno']);
		const res2 = resposta();
		await rf.listar({ userId: 1, query: { texto: 'a', somente_total: '1' } }, res2);
		expect(res2.corpo).toEqual({ total: 2 });
	});

	test('períodos em ordem natural (mês/ano) e gráfico na sequência', async () => {
		mockBanco([
			{ chave: '2026-02', nome: '02/2026', notas: 1, total: '50' },
			{ chave: '2025-12', nome: '12/2025', notas: 1, total: '80' },
			{ chave: '2026-01', nome: '01/2026', notas: 1, total: '10' },
		]);
		const res = resposta();
		await rf.listar({ userId: 1, query: { agrupar: 'mes' } }, res);
		expect(res.corpo.data.map((l) => l.nome)).toEqual(['12/2025', '01/2026', '02/2026']);
		expect(res.corpo.grafico.map((g) => g.nome)).toEqual(['12/2025', '01/2026', '02/2026']);
	});

	test('filtro avançado inválido responde 422', async () => {
		const res = resposta();
		await rf.listar({ userId: 1, query: { avancado: '{"op":"E","itens":[{"campo":"nao_existe","operador":"em","valor":[1]}]}' } }, res);
		expect(res.statusCode).toBe(422);
	});
});

describe('unidade', () => {
	test('só consulta a unidade base dos produtos da página', async () => {
		db.query.mockResolvedValue([{ produto: 15, unidade: 'UN' }]);
		const ctx = await contexto({ userId: 1, query: { agrupar: 'produto', colunas: 'nome,total,unidade' } });
		const linhas = await rf._interno.preencherUnidades(ctx, [{ chave: '15', nome: 'X' }, { chave: '16', nome: 'Y' }]);
		expect(linhas.map((l) => l.unidade)).toEqual(['UN', '']);
		expect(db.query.mock.calls[0][1].replacements).toEqual({ codigos: [15, 16] });
	});
});

describe('ordenar', () => {
	test('nulos por último e desempate pelo nome', () => {
		const l = ordenar([{ nome: 'B', total: 5 }, { nome: 'A', total: null }, { nome: 'C', total: 5 }], 'total', 'desc');
		expect(l.map((x) => x.nome)).toEqual(['B', 'C', 'A']);
	});
});
