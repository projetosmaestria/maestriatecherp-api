/*
 * Compras do cliente e Reativação de clientes (docs/clientes/reativacao.md), sem banco:
 *   - regra única de compra (utils/compras_cliente.js): nota de cliente, não cancelada, de transação de saída, até hoje,
 *     só nas empresas liberadas; permissões 477.01/477.02;
 *   - catálogo de clientes (controllers/geral/cliente_filtros.js): campos de compra pelas notas, 477.02 no permitido(),
 *     colunas com cadeado e filtros prontos;
 *   - Alterações dinâmicas: filtro "Compras" (modos, dias, data e permissão), códigos e filtros da reativação;
 *   - Reativação (controllers/vendas/clientes_reativacao.js): faixas, situação, valor que deixou de comprar,
 *     indicadores, evolução mensal, 403 sem 394.01, valores só com 394.04, empresa não liberada e filtros inválidos.
 * Rodar: npx jest test/vendas/clientes_reativacao.test.js
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockPermissoes = new Set();
const mockFiliais = { lista: null };
const mockConsultas = [];
let mockRespostas = [];

jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql, opcoes) => {
		mockConsultas.push({ sql: String(sql).replace(/\s+/g, ' '), repl: (opcoes && opcoes.replacements) || {} });
		const r = mockRespostas.shift();
		return typeof r === 'function' ? r(sql) : (r || []);
	}),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async (req) => (req.supervisor === 'S' ? null : mockFiliais.lista)),
	condicao: jest.fn(async (req, coluna) => {
		const lista = req.supervisor === 'S' ? null : mockFiliais.lista;
		if (lista === null) return '';
		return lista.length ? ` AND ${coluna} IN (${lista.join(',')})` : ' AND 1 = 0';
	}),
	liberada: jest.fn(async (req, f) => req.supervisor === 'S' || mockFiliais.lista === null || mockFiliais.lista.includes(Number(f))),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/projuris_campo', () => ({ permitido: async () => () => true }));
jest.mock('../../utils/parametros_cliente', () => ({
	colunasExistentes: jest.fn(async (t, lista) => lista),
	empresaDoLogin: jest.fn(async () => ({ filial: 1 })),
}));

const compras = require('../../utils/compras_cliente');
const filtrosCliente = require('../../controllers/geral/cliente_filtros');
const alteracao = require('../../controllers/geral/cliente_alteracao');
const reativacao = require('../../controllers/vendas/clientes_reativacao');
const { ErroFiltro, compilar } = require('../../utils/filtro_avancado');

const req = (extra = {}) => ({ userId: 5, tipo: 'V', supervisor: 'N', query: {}, ...extra });
const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (s) => { r.statusCode = s; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};

beforeEach(() => {
	mockPermissoes.clear();
	mockFiliais.lista = [1];
	mockConsultas.length = 0;
	mockRespostas = [];
});

describe('regra única de compra (utils/compras_cliente.js)', () => {
	test('só nota de cliente, não cancelada, emitida até hoje e de transação de saída', () => {
		expect(compras.CONDICAO()).toBe("nf.CLI_FOR = 'C' AND IFNULL(nf.CANCELADA, 'N') <> 'S' AND nf.DATA_EMISSAO > '1900-01-01' AND nf.DATA_EMISSAO <= CURDATE()");
		expect(compras.TRANSACAO()).toContain("t.ENT_SAI = 'S'");
		expect(compras.TRANSACAO()).toContain('t.FILIAL = nf.FILIAL');
		// Saída sem "Gerar BI" também conta (como o desktop)
		expect(compras.DE()).not.toContain('GERAR_BI');
	});

	test('a empresa (filial) entra em todas as consultas, inclusive no valor histórico e na subconsulta da última', () => {
		const fil = ' AND nf.FILIAL IN (1)';
		expect(compras.ultima('c.CODIGO', fil)).toContain('nf.FILIAL IN (1)');
		expect(compras.valorAntesDaUltima('c.CODIGO', fil).match(/FILIAL IN \(1\)/g)).toHaveLength(2);
		expect(compras.HISTORICO(fil).match(/FILIAL IN \(1\)/g)).toHaveLength(2);
		expect(compras.AGREGADO(fil)).toContain('GROUP BY nf.CODIGO_CLI_FOR');
	});

	test('permissões: supervisor vê tudo; vendedor sem 477.01 não vê a data; com 001.18 precisa da 477.02', async () => {
		expect(await compras.contexto(req({ supervisor: 'S' }))).toMatchObject({ verData: true, verOutros: true, filialNf: '' });

		const semNada = await compras.contexto(req());
		expect(semNada).toMatchObject({ verData: false, veOutrosClientes: false, verOutros: true, filialNf: ' AND nf.FILIAL IN (1)' });
		expect(compras.podeFiltrarData(semNada)).toBe(false);

		mockPermissoes.add('477.01'); mockPermissoes.add('001.18');
		const semOutros = await compras.contexto(req());
		expect(semOutros).toMatchObject({ verData: true, veOutrosClientes: true, verOutros: false });
		expect(compras.podeFiltrarData(semOutros)).toBe(false);
		expect(compras.comPermissaoData('X', semOutros, 'c.VENDEDOR')).toBe("IF(c.VENDEDOR = 5, X, '-')");
		expect(compras.veDataDo(semOutros, 5)).toBe(true);
		expect(compras.veDataDo(semOutros, 6)).toBe(false);

		mockPermissoes.add('477.02');
		expect(compras.podeFiltrarData(await compras.contexto(req()))).toBe(true);
		// Quem não é vendedor só precisa da 477.01
		mockPermissoes.clear(); mockPermissoes.add('477.01');
		expect(compras.podeFiltrarData(await compras.contexto(req({ tipo: 'F' })))).toBe(true);
		expect(compras.comPermissaoData('X', { verData: false }, 'c.VENDEDOR')).toBe("'-'");
	});

	test('empresa escolhida fora das liberadas fica marcada (a tela responde 403)', async () => {
		const ctx = await compras.contexto(req(), { filial: 2 });
		expect(ctx.filialNegada).toBe(true);
		const ok = await compras.contexto(req({ _comprasCliente: undefined }), { filial: 1 });
		expect(ok.filialNegada).toBeUndefined();
		expect(ok.filialNf).toBe(' AND nf.FILIAL IN (1) AND nf.FILIAL = 1');
	});
});

describe('catálogo de clientes: campos de compra', () => {
	test('campos novos pelas notas e o da cadastro renomeado, com a ajuda do ATUALIZA_DATA_COMPRA_REDE_GRUPO', () => {
		const c = filtrosCliente.campos({ filialNf: ' AND nf.FILIAL IN (3)' });
		expect(c.ultima_compra.rotulo).toBe('Última compra (cadastro)');
		expect(c.ultima_compra.ajuda).toContain('ATUALIZA_DATA_COMPRA_REDE_GRUPO');
		for (const k of ['ultima_compra_nf', 'dias_sem_comprar', 'qtd_compras', 'valor_comprado', 'valor_comprado_12m']) {
			expect(c[k].sql).toContain('nf.FILIAL IN (3)');
			expect(c[k].sql).toContain("t.ENT_SAI = 'S'");
		}
		const col = filtrosCliente.colunas({ verData: true, verOutros: true, filialNf: '' });
		expect(Object.keys(col)).toEqual(expect.arrayContaining(['ultima_compra_nf', 'dias_sem_comprar', 'qtd_compras', 'valor_comprado', 'valor_comprado_12m']));
	});

	test('permitido(): data e dias da compra seguem a 477.01 e a 477.02 (como Aniversariantes)', async () => {
		const campos = filtrosCliente.campos();
		let p = await filtrosCliente.permitido(req());
		expect(p('ultima_compra_nf', campos.ultima_compra_nf)).toBe(false);
		expect(p('ultima_compra', campos.ultima_compra)).toBe(false);
		expect(p('qtd_compras', campos.qtd_compras)).toBe(true);
		expect(p('nome', campos.nome)).toBe(true);
		// Coluna (sem a marca dataCompra) continua: a linha mostra o cadeado
		expect(p('ultima_compra_nf', filtrosCliente.colunas().ultima_compra_nf)).toBe(true);

		mockPermissoes.add('477.01'); mockPermissoes.add('001.18');
		p = await filtrosCliente.permitido(req());
		expect(p('dias_sem_comprar', campos.dias_sem_comprar)).toBe(false);
		mockPermissoes.add('477.02');
		p = await filtrosCliente.permitido(req());
		expect(p('dias_sem_comprar', campos.dias_sem_comprar)).toBe(true);
	});

	test('sem permissão o filtro avançado pela última compra é recusado', async () => {
		const def = { op: 'E', itens: [{ campo: 'ultima_compra_nf', operador: 'mais_de_dias', valor: 180 }] };
		const p = await filtrosCliente.permitido(req());
		expect(() => compilar(def, filtrosCliente.campos(), { permitido: p })).toThrow(ErroFiltro);
		const ok = compilar(def, filtrosCliente.campos(), { permitido: () => true });
		expect(ok.sql).toContain("> '1900-01-01'");
	});

	test('colunas com cadeado por linha sem a 477.02', () => {
		const col = filtrosCliente.colunas({ verData: true, verOutros: false, userId: 5, filialNf: '' });
		expect(col.ultima_compra_nf.sql).toMatch(/^IF\(cad_clie\.VENDEDOR = 5, /);
		expect(col.dias_sem_comprar.tipo).toBe('compra_dias');
		expect(filtrosCliente.colunas({ verData: false, verOutros: true }).ultima_compra.sql).toBe("'-'");
	});

	test('filtros prontos pelas notas: 90, 180 e 365 dias, nunca comprou e comprou nos últimos 30', () => {
		const compra = filtrosCliente.ATALHOS.filter((a) => a.definicao.itens.some((i) => i.campo === 'ultima_compra_nf'));
		expect(compra.map((a) => a.nome)).toEqual(['Sem compra há mais de 90 dias', 'Sem compra há mais de 180 dias', 'Sem compra há mais de 365 dias', 'Nunca comprou', 'Comprou nos últimos 30 dias']);
	});
});

describe('Alterações dinâmicas: filtro "Compras"', () => {
	const sup = () => req({ supervisor: 'S', _comprasCliente: undefined });

	test('modos e valores', async () => {
		let c = await alteracao.condicaoFiltros(sup(), { compras: 'nunca' });
		expect(c.where).toContain('NOT EXISTS (SELECT 1 FROM');
		c = await alteracao.condicaoFiltros(sup(), { compras: 'sem' });
		expect(c.repl.comprasDias).toBe(180);
		expect(c.where).toContain('< CURDATE() - INTERVAL :comprasDias DAY');
		c = await alteracao.condicaoFiltros(sup(), { compras: 'compraram', compras_dias: '45' });
		expect(c.repl.comprasDias).toBe(45);
		c = await alteracao.condicaoFiltros(sup(), { compras: 'apos', compras_data: '2026-08-01' });
		expect(c.where).toContain('nf.DATA_EMISSAO >= :comprasData');
		// "Não compraram a partir de": só quem comprou antes (a última < data); quem nunca comprou fica de fora
		c = await alteracao.condicaoFiltros(sup(), { compras: 'nao_apos', compras_data: '2026-08-01' });
		expect(c.where).toMatch(/\(SELECT MAX\(nf\.DATA_EMISSAO\) .*\) < :comprasData/);
	});

	test('inválidos e sem permissão: 422 (ErroFiltro)', async () => {
		await expect(alteracao.condicaoFiltros(sup(), { compras: 'xx' })).rejects.toThrow(ErroFiltro);
		await expect(alteracao.condicaoFiltros(sup(), { compras: 'apos' })).rejects.toThrow('Informe a data');
		await expect(alteracao.condicaoFiltros(sup(), { compras: 'sem', compras_dias: '0' })).rejects.toThrow(ErroFiltro);
		mockPermissoes.add('001.18');
		await expect(alteracao.condicaoFiltros(req(), { compras: 'nunca' })).rejects.toThrow('477.01');
	});

	test('códigos (selecionados na reativação) e colunas novas', async () => {
		const c = await alteracao.condicaoFiltros(sup(), { codigos: '10,11,x' });
		expect(c.where).toContain('cad_clie.CODIGO IN (10,11)');
		const col = alteracao.colunas({ verData: true, verOutros: true, filialNf: ' AND nf.FILIAL IN (1)' });
		expect(col.qtd_notas.sql).toContain('COUNT(*)');
		expect(col.total_faturado.sql).toContain('SUM(nf.TOTAL_NF)');
		expect(col.dias_sem_comprar.tipo).toBe('compra_dias');
	});
});

describe('Reativação: regras de cálculo', () => {
	test('faixas fixas e situação pelos parâmetros', () => {
		expect([0, 30, 31, 90, 91, 180, 181, 365, 366, null].map(reativacao.faixaDe))
			.toEqual(['0_30', '0_30', '31_90', '31_90', '91_180', '91_180', '181_365', '181_365', '365', 'nunca']);
		const p = { risco: 90, inativo: 180 };
		expect([10, 90, 91, 180, 181, null].map((d) => reativacao.situacaoDe(d, p))).toEqual(['ativo', 'ativo', 'risco', 'risco', 'inativo', 'nunca']);
	});

	test('valor que deixou de comprar = média mensal dos 12 meses antes da última × meses parado (teto de 12)', () => {
		expect(reativacao.mesesBase('2024-01-10', '2025-06-20')).toBe(12);
		expect(reativacao.mesesBase('2025-04-02', '2025-06-20')).toBe(3);
		// 12.000 em 12 meses = 1.000/mês; 365,25 dias parado = 12 meses
		expect(reativacao.valorParado({ valor_historico: 12000, primeira: '2023-01-01', ultima: '2025-01-01', dias: 365.25 })).toBe(12000);
		// Teto de 12 meses parado: 3 anos sem comprar valem como 12 meses
		expect(reativacao.valorParado({ valor_historico: 12000, primeira: '2020-01-01', ultima: '2023-01-01', dias: 1095 })).toBe(12000);
		// Abaixo do teto vale o tempo parado (6 meses = 6.000)
		expect(reativacao.valorParado({ valor_historico: 12000, primeira: '2023-01-01', ultima: '2025-01-01', dias: 182.625 })).toBe(6000);
		expect(reativacao.MESES_PARADO_MAX).toBe(12);
	});

	test('indicadores e quebras (inativos por vendedor); sem 394.04 o valor volta nulo', () => {
		const p = { risco: 90, inativo: 180 };
		const linhas = [
			{ codigo: 1, ultima: '2026-11-01', dias: 10, vendedor: 3, vendedor_nome: 'Rafael' },
			{ codigo: 2, ultima: '2026-06-01', dias: 150, vendedor: 3 },
			{ codigo: 3, ultima: '2025-11-01', dias: 380, vendedor: 3, vendedor_nome: 'Rafael', valor_historico: 1200, primeira: '2024-01-01' },
			{ codigo: 4, ultima: '2026-03-01', dias: 260, vendedor: 0, valor_historico: 0 },
			{ codigo: 5, ultima: null, dias: null, vendedor: 7 },
		];
		const r = reativacao.resumir(linhas, p);
		expect(r.indicadores).toMatchObject({ carteira: 5, ativos: 1, risco: 1, inativos: 2, nunca: 1, valor_parado_clientes: 2 });
		expect(r.indicadores.valor_parado).toBeGreaterThan(0);
		expect(r.faixas.map((f) => f.clientes)).toEqual([1, 0, 1, 1, 1, 1]);
		expect(r.quebras.vendedor).toEqual([{ chave: '3', rotulo: 'Rafael', clientes: 1 }, { chave: '', rotulo: 'Sem vendedor', clientes: 1 }]);
		expect(reativacao.resumir(linhas, p, { valores: false }).indicadores.valor_parado).toBeNull();
	});

	test('evolução mensal: ativos, em risco, inativos e nunca a partir das contagens', () => {
		const linhas = [
			{ primeira: '2025-01-01', cadastro: '2024-01-01' }, { primeira: '2025-05-01', cadastro: null },
			{ primeira: null, cadastro: '2026-10-15' }, { primeira: '2025-02-01', cadastro: '2026-11-01' },
		];
		const e = reativacao.evolucaoMensal(['2026-09-30', '2026-10-31'], [{ fim: '2026-09-30', ativos: 1, recentes: 2 }], linhas);
		expect(e[0]).toEqual({ mes: '2026-09', fim: '2026-09-30', ativos: 1, risco: 1, inativos: 1, nunca: 0 });
		expect(e[1]).toMatchObject({ ativos: 0, risco: 0, inativos: 3, nunca: 1 });
		expect(reativacao.fimDosMeses(new Date(2026, 10, 23, 12))).toHaveLength(12);
		expect(reativacao.fimDosMeses(new Date(2026, 10, 23, 12))[0]).toBe('2025-12-31');
	});
});

describe('Reativação: acesso, valores e filtros', () => {
	test('sem 394.01: 403 com o caminho', async () => {
		const res = resposta();
		await reativacao.painel(req({ query: {} }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('394.01');
	});

	test('empresa não liberada: 403', async () => {
		mockPermissoes.add('394.01');
		const res = resposta();
		await reativacao.lista(req({ query: { filial: '2' } }), res);
		expect(res.statusCode).toBe(403);
	});

	test('lista sem 394.04: valores nulos; data de cliente de outro vendedor com cadeado sem 477.02', async () => {
		mockPermissoes.add('394.01'); mockPermissoes.add('001.18');
		mockRespostas = [
			[], // parâmetros da empresa
			[{ total: 2 }],
			[
				{ codigo: 1, nome: 'A', apelido: '', vendedor_id: 5, ultima: '2026-01-01', dias: 300, notas: 4, total: 400, valor_historico: 400, ticket: 100 },
				{ codigo: 2, nome: 'B', apelido: 'Bê', vendedor_id: 9, ultima: '2026-01-01', dias: 300, notas: 2, total: 50, valor_historico: 50, ticket: 25 },
			],
		];
		const res = resposta();
		await reativacao.lista(req({ query: {} }), res);
		expect(res.statusCode).toBe(200);
		const [a, b] = res.corpo.data;
		expect(a).toMatchObject({ valor_historico: null, ticket: null, dias: 300, data_bloqueada: false, situacao: 'inativo' });
		expect(b).toMatchObject({ titulo: 'Bê', dias: null, ultima: null, data_bloqueada: true });
		// Sem 394.04 a ordem padrão é a quantidade de notas (não revela o valor)
		expect(mockConsultas[mockConsultas.length - 1].sql).toContain('ORDER BY notas DESC');
		// Carteira: o vendedor sem... com 001.18 vê todos; prospects ficam fora
		expect(mockConsultas[1].sql).toContain("IFNULL(cad_clie.CLIENTE_CONTATO, 'N') <> 'S'");
	});

	test('filtros da lista: faixa padrão (em risco e inativos), valor mínimo, segmento e inválidos', async () => {
		const sup = req({ supervisor: 'S', _comprasCliente: undefined });
		const param = { risco: 90, inativo: 180 };
		let c = await reativacao.condicaoClientes(sup, { valor_minimo: '1500', segmento: 'midia:3', vendedor: '0', situacao: 'bloqueados' }, { param });
		expect(c.repl).toMatchObject({ reRisco: 90, reMinimo: 1500, reSegmento: 3, reVendedor: 0 });
		expect(c.where).toContain("cad_clie.BLOQUEADO = 'S'");
		c = await reativacao.condicaoClientes(sup, { faixa: '181_365' }, { param });
		expect(c.where).toContain('BETWEEN 181 AND 365');
		c = await reativacao.condicaoClientes(sup, { faixa: 'nunca' }, { param });
		expect(c.where).toContain('NOT EXISTS');
		c = await reativacao.condicaoClientes(sup, { faixa: 'todos' }, { param, lista: true });
		expect(c.where).not.toContain('DATEDIFF');
		await expect(reativacao.condicaoClientes(sup, { faixa: 'xx' }, { param })).rejects.toThrow(ErroFiltro);
		await expect(reativacao.condicaoClientes(sup, { segmento: 'x:1' }, { param })).rejects.toThrow(ErroFiltro);
		// Vendedor sem 001.18: só a própria carteira
		c = await reativacao.condicaoClientes(req({ _comprasCliente: undefined }), {}, { param, lista: false });
		expect(c.where).toContain('cad_clie.VENDEDOR = :reUsuario');
	});

	test('parâmetros inválidos da empresa voltam ao padrão (90 e 180)', async () => {
		mockRespostas = [[{ risco: 200, inativo: 100 }]];
		expect(await reativacao.parametros(1)).toMatchObject({ risco: 90, inativo: 180 });
		mockRespostas = [[{ risco: 60, inativo: 120 }]];
		expect(await reativacao.parametros(1)).toMatchObject({ risco: 60, inativo: 120 });
	});
});
