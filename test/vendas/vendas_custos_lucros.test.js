/*
 * Vendas, custos e lucros (GET /vendas_custos_lucros, controllers/vendas/vendas_custos_lucros.js), sem banco:
 * permissão 321.01, período, filtro avançado inválido, montagem da consulta (data, transações, tributos e comissão só
 * quando pedidos), indicadores calculados sobre as somas (não a soma dos percentuais), curva ABC, busca, ordem e páginas.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ ehSupervisor: (s) => s === 'S', verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/parametros_cliente', () => ({
	empresaDoLogin: jest.fn(async () => ({ DECIMAL_PROD_QTDE: 2, DECIMAL_PROD_UNIT: 4, SISTEMA: 'L' })),
	colunasExistentes: jest.fn(async (t, lista) => lista),
}));
const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const vcl = require('../../controllers/vendas/vendas_custos_lucros');

const { contexto, sqlAgrupado, sqlTotal, calcular, aplicarAbc, totalizar, periodoAnterior, formato, agrupamentoEfetivo, cache } = vcl._interno;
const cat = require('../../controllers/vendas/vendas_custos_lucros_filtros');
const semEspacos = (s) => String(s).replace(/\s+/g, ' ').trim();

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

const LINHAS = [
	{ chave: '1', codigo: '1', nome: 'Marca A', sub0: 'Grupo X', notas: 10, clientes: 5, quantidade: '10', bruto: '1100', desconto: '100', preco_tabela: '1200', custo_tabela: '600', liquido_tabela: '1000', custo: '600', devolvido: '0', lbv: '0' },
	{ chave: '2', codigo: '2', nome: 'Marca B', sub0: '', notas: 3, clientes: 2, quantidade: '5', bruto: '300', desconto: '0', preco_tabela: '300', custo: '200', devolvido: '0', lbv: '0' },
	{ chave: '3', codigo: '3', nome: 'Marca Ç', sub0: null, notas: 1, clientes: 1, quantidade: '1', bruto: '100', desconto: '0', preco_tabela: '100', custo: '150', devolvido: '0', lbv: '0' },
	{ chave: '0', codigo: '0', nome: 'Sem marca', notas: 0, clientes: 0, quantidade: '-2', bruto: '-50', desconto: '0', preco_tabela: '-50', custo: '0', devolvido: '50', lbv: '0' },
];

function mockBanco(linhas = LINHAS) {
	db.query.mockImplementation(async (sql) => {
		const s = semEspacos(sql);
		if (s.includes('GROUP BY 1 ORDER BY 2 DESC')) return [{ unidade: 'UN', quantidade: '14' }];
		if (s.includes('AS notas_devolucao')) return [{ notas: 13, clientes: 7, notas_devolucao: 1 }];
		if (!s.includes('GROUP BY')) return [{ quantidade: '8', bruto: '1000', desconto: '0', custo: '700', preco_tabela: '0' }];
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
	test('sem 321.01 responde 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const ctx = await contexto({ userId: 5, query: {} });
		expect(ctx.erro.status).toBe(403);
		expect(ctx.erro.corpo.message).toContain('321 - Relatório de venda/custo/lucro - Produtos');
		expect(helper.verificarPermissao).toHaveBeenCalledWith('321.01', 5);
	});

	test('serviços exigem 337.01 e tudo as duas (como os dois relatórios do desktop)', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '321.01');
		const servicos = await contexto({ userId: 5, query: { itens: 'servicos' } });
		expect(servicos.erro.status).toBe(403);
		expect(servicos.erro.corpo.message).toContain('337 - Relatório de venda/custo/lucro - Serviços');
		expect((await contexto({ userId: 5, query: { itens: 'tudo' } })).erro.corpo.permissao).toBe('337.01');
		expect((await contexto({ userId: 5, query: {} })).erro).toBeUndefined();
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '337.01');
		expect((await contexto({ userId: 5, query: { itens: 'servicos' } })).erro).toBeUndefined();
		expect((await contexto({ userId: 5, query: { itens: 'tudo' } })).erro.corpo.permissao).toBe('321.01');
	});

	test('período: data final antes da inicial e mais de dois anos dão 422; sem datas vale o mês atual', async () => {
		expect((await contexto({ query: { data_inicial: '2026-05-10', data_final: '2026-05-01' } })).erro.status).toBe(422);
		expect((await contexto({ query: { data_inicial: '2023-01-01', data_final: '2026-01-01' } })).erro.status).toBe(422);
		const ctx = await contexto({ query: {} });
		expect(ctx.ini.slice(8)).toBe('01');
		expect(ctx.agrupar).toBe('produto');
		expect(ctx.custo).toBe('medio');
		expect(ctx.transacoes).toBe('bi');
	});

	test('empresa não liberada dá 403; filtro avançado com campo fora do catálogo dá 422', async () => {
		filiais.permitidas.mockResolvedValue([1, 2]);
		expect((await contexto({ query: { filial: '3' } })).erro.status).toBe(403);
		expect((await contexto({ query: { filial: '2' } })).filiais).toEqual([2]);
		const ctx = await contexto({ query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 1 }] }) } });
		expect(ctx.erro.status).toBe(422);
	});

	test('curva ABC: limites dentro de 1–99 e B sem passar de 100%', async () => {
		const ctx = await contexto({ query: { abc_a: '95', abc_b: '20', abc_base: 'lucro' } });
		expect(ctx.abc).toEqual({ base: 'lucro', a: 95, b: 5 });
	});
});

describe('consulta', () => {
	test('data de emissão, todas as transações de venda, último custo e empresas liberadas', async () => {
		filiais.permitidas.mockResolvedValue([1, 4]);
		const ctx = await contexto({ query: { tipo_data: 'emissao', transacoes: 'todas', custo: 'ultimo', agrupar: 'marca' } });
		const sql = semEspacos(sqlAgrupado(ctx));
		expect(sql).toContain('nf.DATA_EMISSAO BETWEEN :ini AND :fim');
		expect(sql).toContain("(((t.ENT_SAI = 'S' AND t.TIPO = 'V') AND NOT (t.TIPO = 'D' AND t.ENT_SAI = 'E')) OR");
		// Chamado 52519: a devolução só entra se a venda devolvida for de transação de venda (ou sem a nota de origem)
		expect(sql).toContain("nf_dev.CODIGO = nf.NF_DEVOLVIDA AND NOT ((ot_dev.ENT_SAI = 'S' AND ot_dev.TIPO = 'V'))");
		expect(sql).toContain('mp.QUANTIDADE * mp.ULT_CUSTO');
		expect(sql).toContain('nf.FILIAL IN (1,4)');
		expect(sql).toContain('GROUP BY IFNULL(p.MARCA, 0)');
		expect(sql).toContain('cad_pmar m');
		// Sem coluna de impostos nem de comissão, a consulta não lê tributos nem comissões
		expect(sql).not.toContain('mvto_tributos');
		expect(sql).not.toContain('comis_ger');
	});

	test('padrão: data de saída, transações com Gerar BI e devoluções; tributos e comissão quando a coluna pede', async () => {
		const ctx = await contexto({ query: { colunas: 'liquido,contribuicao' } });
		const sql = semEspacos(sqlAgrupado(ctx));
		expect(sql).toContain('nf.DATA_SAIDA_ENTRADA BETWEEN');
		expect(sql).toContain("(IFNULL(t.GERAR_BI, 'N') = 'S' AND NOT (t.TIPO = 'D' AND t.ENT_SAI = 'E')) OR ((t.TIPO = 'D' AND t.ENT_SAI = 'E') AND NOT EXISTS");
		expect(sql).toContain("nf_dev.CODIGO = nf.NF_DEVOLVIDA AND NOT (IFNULL(ot_dev.GERAR_BI, 'N') = 'S')");
		expect(sql).toContain('mvto_tributos tt');
		expect(sql).toContain('comis_ger cg WHERE cg.COD_NF = nf.CODIGO AND cg.VEND = nf.VEND1');
	});

	test('agrupamento por mês usa a coluna de data escolhida', async () => {
		const ctx = await contexto({ query: { agrupar: 'mes', tipo_data: 'emissao' } });
		expect(semEspacos(sqlAgrupado(ctx))).toContain("GROUP BY DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m')");
	});
});

describe('cálculos', () => {
	test('lucro, % de lucro, markup, esperado e o que deixou de ganhar no desconto', () => {
		const l = calcular({ quantidade: 10, bruto: 1100, desconto: 100, preco_tabela: 1200, custo_tabela: 600, liquido_tabela: 1000, custo: 600 }, 2000);
		expect(l.liquido).toBe(1000);
		expect(l.lucro).toBe(400);
		expect(l.margem).toBe(40);
		expect(l.markup).toBeCloseTo(66.667, 2);
		expect(l.lucro_esperado).toBe(600);
		expect(l.margem_esperada).toBe(50);
		expect(l.perda_desconto).toBe(200);
		expect(l.dif_margem).toBe(-10);
		expect(l.unitario).toBe(100);
		expect(l.participacao).toBe(50);
	});

	test('esperado só com os itens que têm preço de tabela; sem nenhum, fica vazio', () => {
		// R$ 1.000 vendidos, só R$ 400 deles com preço de tabela (R$ 500, custo R$ 200)
		const l = calcular({ bruto: 1000, custo: 700, preco_tabela: 500, custo_tabela: 200, liquido_tabela: 400 });
		expect(l.lucro_esperado).toBe(300);
		expect(l.margem_esperada).toBe(60);
		expect(l.perda_desconto).toBe(100);
		expect(l.dif_margem).toBe(-10);
		const sem = calcular({ bruto: 1000, custo: 700 });
		expect(sem.lucro_esperado).toBeNull();
		expect(sem.perda_desconto).toBeNull();
	});

	test('margem de contribuição desconta ICMS, PIS, COFINS, FCP e comissão (não ST nem IPI)', () => {
		const l = calcular({ bruto: 1000, custo: 500, icms: 120, pis: 16.5, cofins: 76, fcp: 10, icms_st: 90, ipi: 50, comissao: 30 });
		expect(l.impostos_venda).toBe(222.5);
		expect(l.contribuicao).toBeCloseTo(247.5, 6);
		expect(l.pct_contribuicao).toBeCloseTo(24.75, 6);
	});

	test('totais: percentuais sobre as somas, não a soma dos percentuais das linhas', () => {
		const t = totalizar([calcular({ bruto: 100, custo: 50 }), calcular({ bruto: 900, custo: 810 })]);
		expect(t.liquido).toBe(1000);
		expect(t.margem).toBeCloseTo(14, 9);
	});

	test('curva ABC pelo acumulado; linhas zeradas ou negativas ficam sem classe', () => {
		const linhas = aplicarAbc([{ liquido: 70 }, { liquido: 20 }, { liquido: 6 }, { liquido: 4 }, { liquido: -5 }, { liquido: 0 }], { base: 'liquido', a: 80, b: 15 });
		expect(linhas.map((l) => l.abc)).toEqual(['A', 'A', 'B', 'C', null, null]);
		expect(linhas[0].pct_abc).toBe(70);
		expect(linhas[3].pct_abc).toBe(100);
	});
});

describe('listagem', () => {
	test('ordena pelo faturamento, pagina, calcula o resumo e guarda o resultado para a próxima página', async () => {
		mockBanco();
		const res = resposta();
		await vcl.listar({ userId: 1, query: { agrupar: 'marca', limit: '2' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(4);
		expect(res.corpo.data.map((l) => l.nome)).toEqual(['Marca A', 'Marca B']);
		expect(res.corpo.data[0].sub).toBe('Grupo X');
		expect(res.corpo.data[0].abc).toBe('A');
		expect(res.corpo.resumo.liquido).toBe(1350);
		expect(res.corpo.resumo.lucro).toBe(400);
		expect(res.corpo.resumo.margem).toBe(29.63);
		expect(res.corpo.resumo.notas).toBe(13);
		// Marca Ç (custo acima da venda) e a linha só de devoluções
		expect(res.corpo.resumo.linhas_prejuizo).toBe(2);
		expect(res.corpo.resumo.unidades).toEqual([{ unidade: 'UN', quantidade: 14 }]);
		const consultas = db.query.mock.calls.length;

		const res2 = resposta();
		await vcl.listar({ userId: 1, query: { agrupar: 'marca', limit: '2', offset: '2', ordem: 'margem', direcao: 'asc' } }, res2);
		expect(db.query.mock.calls.length).toBe(consultas);
		// % de lucro: Ç -50, B 33,33, A 40 e a linha só de devoluções sem % (líquido negativo) por último
		expect(res2.corpo.data.map((l) => l.nome)).toEqual(['Marca A', 'Sem marca']);
		expect(res2.corpo.data[1].margem).toBeNull();
	});

	test('busca sem acento no nome e no código; resumo sem notas (que valem para o período inteiro)', async () => {
		mockBanco();
		const res = resposta();
		await vcl.listar({ userId: 1, query: { agrupar: 'marca', texto: 'marca c' } }, res);
		expect(res.corpo.total).toBe(1);
		expect(res.corpo.data[0].nome).toBe('Marca Ç');
		expect(res.corpo.resumo.notas).toBeNull();
		expect(res.corpo.resumo.margem).toBe(-50);
	});

	test('somente_total devolve só a quantidade de linhas (contagem do filtro avançado)', async () => {
		mockBanco();
		const res = resposta();
		await vcl.listar({ userId: 1, query: { agrupar: 'marca', somente_total: '1' } }, res);
		expect(res.corpo).toEqual({ total: 4 });
	});
});

describe('etapa 2: detalhamento, comparação, formato e análises salvas', () => {
	test('detalhe vira uma condição por nível pela chave do agrupamento (com as junções dele); inválido dá 422', async () => {
		const ctx = await contexto({ query: { agrupar: 'produto', detalhe: JSON.stringify([{ agrupar: 'marca', chave: '3' }, { agrupar: 'mes', chave: '2026-05' }]) } });
		const sql = semEspacos(sqlAgrupado(ctx));
		expect(sql).toContain('CAST(IFNULL(p.MARCA, 0) AS CHAR) = :dt0');
		expect(sql).toContain("CAST(DATE_FORMAT(nf.DATA_SAIDA_ENTRADA, '%Y-%m') AS CHAR) = :dt1");
		expect((await contexto({ query: { detalhe: JSON.stringify([{ agrupar: 'senha', chave: '1' }]) } })).erro.status).toBe(422);
		expect((await contexto({ query: { detalhe: 'x' } })).erro.status).toBe(422);
	});

	test('período anterior de mesmo tamanho, mesmo período do ano anterior ou sem comparação', () => {
		expect(periodoAnterior({ ini: '2026-11-01', fim: '2026-11-30', comparar: 'anterior' })).toEqual({ ini: '2026-10-02', fim: '2026-10-31' });
		expect(periodoAnterior({ ini: '2026-11-01', fim: '2026-11-30', comparar: 'ano' })).toEqual({ ini: '2025-11-01', fim: '2025-11-30' });
		expect(periodoAnterior({ ini: '2026-11-01', fim: '2026-11-30', comparar: 'nao' })).toBeNull();
	});

	test('total sem agrupar para a comparação', async () => {
		const ctx = await contexto({ query: {} });
		expect(semEspacos(sqlTotal(ctx))).not.toContain('GROUP BY');
	});

	test('formato: casas e "Editora/Marca" da empresa do login (Livraria); listagem devolve o período anterior', async () => {
		expect(await formato({})).toEqual({ casas_qtde: 2, casas_unit: 4, marca: 'Editora/Marca' });
		mockBanco();
		const res = resposta();
		await vcl.listar({ userId: 1, query: { agrupar: 'marca', data_inicial: '2026-11-01', data_final: '2026-11-30' } }, res);
		expect(res.corpo.anterior).toMatchObject({ ini: '2026-10-02', fim: '2026-10-31' });
		expect(res.corpo.anterior.resumo.liquido).toBe(1000);
		expect(res.corpo.anterior.resumo.margem).toBe(30);
		expect(res.corpo.formato.marca).toBe('Editora/Marca');
	});

	test('ordem pela chave é por texto (meses de anos diferentes na ordem certa)', () => {
		const { ordenar } = vcl._interno;
		const linhas = ordenar([{ chave: '2026-01', nome: '01/2026' }, { chave: '2025-12', nome: '12/2025' }, { chave: '2026-02', nome: '02/2026' }], 'chave', 'asc');
		expect(linhas.map((l) => l.chave)).toEqual(['2025-12', '2026-01', '2026-02']);
	});

	test('análise salva: exige a configuração e um agrupamento válido', () => {
		expect(cat.validarAnalise({ op: 'E', itens: [] })).toHaveLength(1);
		expect(cat.validarAnalise({ op: 'E', itens: [], analise: { agrupar: 'marca', colunas: ['liquido'] } })).toEqual([]);
		expect(cat.validarAnalise({ op: 'E', itens: [], analise: { agrupar: 'x' } })).toEqual(['Agrupamento inválido na análise.']);
		expect(cat.validarAnalise({ op: 'E', itens: [], analise: { agrupar: 'marca', detalhe: [{ agrupar: 'y' }] } })).toEqual(['Detalhamento inválido na análise.']);
	});
});

describe('etapa 3: serviços e tudo', () => {
	test('produtos lê mvto_produtos direto; serviços lê só mvto_servicos, com o cadastro e o grupo de serviço', async () => {
		const prod = semEspacos(sqlAgrupado(await contexto({ query: {} })));
		expect(prod).toContain("JOIN teste_principal.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F'");
		expect(prod).not.toContain('mvto_servicos');
		const ctx = await contexto({ query: { itens: 'servicos', agrupar: 'grupo', colunas: 'liquido,iss' } });
		const sql = semEspacos(sqlAgrupado(ctx));
		expect(sql).toContain("SELECT 'S' AS PROD_SERV, s.CHAVE_MVTO, s.ITEM, s.SERVICO AS PRODUTO");
		expect(sql).not.toContain('FROM teste_principal.mvto_produtos m ');
		expect(sql).toContain("cad_serv sv ON sv.CODIGO = mp.PRODUTO AND mp.PROD_SERV = 'S'");
		expect(sql).toContain('cad_sgru gs ON gs.CODIGO = sv.GRUPO');
		expect(sql).toContain('tt.PROD_SERV = CONVERT(mp.PROD_SERV USING latin1)');
		expect(sql).toContain('AS iss');
		expect(sql).toContain("GROUP BY CONCAT(mp.PROD_SERV, '-', IFNULL(IF(mp.PROD_SERV = 'S', sv.GRUPO, p.GRUPO), 0))");
	});

	test('tudo junta produtos e serviços, cada parte limitada ao período; frete só de produto', async () => {
		const ctx = await contexto({ query: { itens: 'tudo', tipo_data: 'emissao' } });
		const sql = semEspacos(sqlAgrupado(ctx));
		expect(sql).toContain('UNION ALL');
		expect(sql).toContain('n1.DATA_EMISSAO BETWEEN :ini AND :fim');
		expect(sql).toContain('n2.DATA_EMISSAO BETWEEN :ini AND :fim');
		expect(sql).toContain("IF(mp.PROD_SERV = 'S', 0, IF(mp.FRETE <> 0");
		expect(sql).toContain("GROUP BY CONCAT(mp.PROD_SERV, '-', mp.PRODUTO)");
	});

	test('agrupamento só de produto não vale em serviços; o de produtos e serviços só em tudo', async () => {
		expect((await contexto({ query: { itens: 'servicos', agrupar: 'marca' } })).agrupar).toBe('produto');
		expect((await contexto({ query: { itens: 'tudo', agrupar: 'marca' } })).agrupar).toBe('marca');
		expect((await contexto({ query: { itens: 'produtos', agrupar: 'tipo_item' } })).agrupar).toBe('produto');
		const ctx = await contexto({ query: { itens: 'tudo', agrupar: 'tipo_item' } });
		expect(semEspacos(sqlAgrupado(ctx))).toContain('GROUP BY mp.PROD_SERV');
		expect(agrupamentoEfetivo({ itens: 'servicos', agrupar: 'produto' }).rotulo).toBe('Serviço');
		expect(agrupamentoEfetivo({ itens: 'tudo', agrupar: 'produto' }).rotulo).toBe('Produto / serviço');
		expect(agrupamentoEfetivo({ itens: 'produtos', agrupar: 'produto' }).chave).toBe('mp.PRODUTO');
	});

	test('filtro avançado: produto e serviço pelo tipo do item; ISS entra nos impostos sobre a venda', async () => {
		const ctx = await contexto({ query: { itens: 'tudo', avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'servico', operador: 'em', valor: ['7'] }] }) } });
		expect(ctx.avancado.sql).toContain("IF(mp.PROD_SERV = 'S', mp.PRODUTO, NULL)");
		const prod = await contexto({ query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'produto', operador: 'em', valor: ['7'] }] }) } });
		expect(prod.avancado.sql).toContain("IF('P' = 'P', mp.PRODUTO, NULL)");
		expect(calcular({ bruto: 100, icms: 10, iss: 5 }).impostos_venda).toBe(15);
	});
});
