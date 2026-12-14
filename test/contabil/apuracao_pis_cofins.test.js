/*
 * Testes da Apuração do PIS/PASEP e da COFINS (services/contabil/apuracao_pis_cofins.js e as rotas pisCofins* de
 * controllers/contabil/apuracao_fiscal.js), sem banco:
 *   - permissão 1051.01 nas três rotas (403 com o caminho), sem que a 313.01 ou a 1050.01 a substituam;
 *   - filtros: lista completa de problemas (422), empresa não liberada, todas as liberadas, período de até um ano,
 *     transações e séries;
 *   - regras do desktop: data de emissão nas saídas e de entrada nas entradas, transação do sentido, itens TIPO F,
 *     série que gera livro, notas não canceladas; base combinada quando falta a base do imposto;
 *   - agrupamento pelo par de CST (o desktop quebrava os grupos da COFINS) ou pelo CFOP, descrições, alíquota só quando
 *     única, totais e o aviso dos itens sem impostos gravados;
 *   - itens de um grupo, paginados.
 * Rodar: npx jest test/contabil/apuracao_pis_cofins
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = { executados: [], liberadas: null, permissoes: new Set(['1051.01']) };

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async (req, coluna) => (mockEstado.liberadas ? ` AND ${coluna} IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => {
	const cache = new Map();
	return {
		banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo',
		porEmpresa: (criar) => () => { if (!cache.has(criar)) cache.set(criar, criar()); return cache.get(criar); },
	};
});

const principal = require('../../databases/sq_principal');
const servico = require('../../services/contabil/apuracao_pis_cofins');
const controller = require('../../controllers/contabil/apuracao_fiscal');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();

function responder(regras) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const texto = espaco(sql);
		mockEstado.executados.push({ sql: texto, replacements: opcoes.replacements });
		for (const [expressao, resposta] of regras) {
			if (expressao.test(texto)) return typeof resposta === 'function' ? resposta(texto, opcoes.replacements || {}) : resposta;
		}
		return [];
	});
}
const consulta = (expressao) => mockEstado.executados.find((e) => expressao.test(e.sql));

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}
const req = (query = {}) => ({ userId: 1, query, params: {}, body: {} });

const EMPRESA = [{ filial: 1, nome: 'Empresa Demo', razao_social: 'Empresa Demo Ltda', cnpj: '11.222.333/0001-81' }];
const grupo = (dados) => ({
	grupo: '01|01', cst_pis: '01', cst_cofins: '01', cfop: '5.102', aliq_pis_min: 1.65, aliq_pis_max: 1.65,
	aliq_cofins_min: 7.6, aliq_cofins_max: 7.6, total: 0, base_pis: 0, valor_pis: 0, base_cofins: 0, valor_cofins: 0,
	itens: 1, notas: 1, sem_tributos: 0, ...dados,
});

const regras = ({ grupos = [], contagem = { notas: 0, notas_sem_tributos: 0 }, itens = [], total = itens.length } = {}) => [
	[/FROM empresas e WHERE e\.FILIAL = :filial/, EMPRESA],
	[/GROUP BY/, grupos],
	[/SELECT COUNT\(DISTINCT N\.CODIGO\) notas/, [contagem]],
	[/SELECT COUNT\(\*\) total/, [{ total }]],
	[/LIMIT :limite OFFSET :offset/, itens],
	[/FROM cad_nf N LEFT JOIN transacoes T/, itens.map((i) => ({ nota: i.nota, numero: String(i.nota * 10), serie: '1', data: '2026-11-03', emissao: '2026-11-02', pessoa: 'Cliente Demo', transacao: 'Venda' }))],
	[/FROM demo_publico\.regras_cfop/, [
		{ ent_sai: 'S', cfop: '102', descricao: 'Venda de mercadoria' },
		{ ent_sai: 'S', cfop: '405', descricao: 'Venda com ST' },
	]],
	[/FROM empresas e WHERE e\.FILIAL > 0/, [{ filial: 1, nome: 'Empresa Demo' }]],
	[/FROM transacoes WHERE ENT_SAI/, [{ filial: 1, codigo: 5, nome: 'Venda', ent_sai: 'S', s1: 1, s2: 0, s3: 3, s4: null, s5: 0 }]],
	[/FROM series/, [{ filial: 1, codigo: 1, nome: 'Série 1' }]],
];

const FILTROS = { filial: 1, inicio: '2026-11-01', fim: '2026-11-30' };

beforeEach(() => {
	jest.clearAllMocks();
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['1051.01']);
});

describe('permissões', () => {
	test.each(['pisCofins', 'pisCofinsItens', 'pisCofinsOpcoes'])('%s sem 1051.01 responde 403 com o caminho', async (rota) => {
		mockEstado.permissoes = new Set(['313.01', '1050.01']);
		responder(regras());
		const res = resposta();
		await controller[rota](req(FILTROS), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('1051.01');
		expect(res.corpo.message).toMatch(/1051 - Apuração de PIS\/COFINS &gt; Marcar Acessar \(1051\.01\)/);
		expect(principal.query).not.toHaveBeenCalled();
	});
});

describe('filtros', () => {
	test('lista todos os problemas numa resposta só (422)', async () => {
		responder(regras());
		const res = resposta();
		await controller.pisCofins(req({ filial: 'x', inicio: '2026-11-31', fim: '', transacoes: '1/5,abc', series: '1-1' }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual([
			'Empresa inválida.',
			'Informe a data inicial do período.',
			'Informe a data final do período.',
			'Transações inválidas: abc.',
			'Séries inválidas: 1-1.',
		]);
	});

	test('período de no máximo um ano e datas na ordem', async () => {
		responder(regras());
		await expect(servico.lerFiltros(req(), { inicio: '2025-01-01', fim: '2026-03-01' })).rejects.toMatchObject({ erros: ['O período pode ter no máximo um ano.'] });
		await expect(servico.lerFiltros(req(), { inicio: '2026-02-10', fim: '2026-02-01' })).rejects.toMatchObject({ erros: ['A data inicial não pode ser posterior à data final.'] });
	});

	test('empresa não liberada ao usuário é recusada', async () => {
		mockEstado.liberadas = [2];
		responder(regras());
		const res = resposta();
		await controller.pisCofins(req(FILTROS), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/não está liberada para você/);
	});

	test('sem empresa: todas as liberadas ao usuário', async () => {
		mockEstado.liberadas = [1, 3];
		responder(regras());
		const res = resposta();
		await controller.pisCofins(req({ inicio: '2026-11-01', fim: '2026-11-30' }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.empresa_texto).toBe('Todas as empresas liberadas');
		expect(consulta(/GROUP BY/).sql).toMatch(/AND N\.FILIAL IN \(1,3\)/);
	});

	test('transações e séries viram FILIAL/CODIGO normalizados', async () => {
		responder(regras());
		await servico.consultar(req(), { ...FILTROS, transacoes: '01/005,1/7', series: '1/1' });
		const c = consulta(/GROUP BY/);
		expect(c.sql).toMatch(/CONCAT\(N\.FILIAL, '\/', N\.TRANSACAO\) IN \(:transacoes\)/);
		expect(c.sql).toMatch(/CONCAT\(N\.FILIAL, '\/', N\.SERIE\) IN \(:series\)/);
		expect(c.replacements.transacoes).toEqual(['1/5', '1/7']);
		expect(c.replacements.series).toEqual(['1/1']);
	});

	test('opções: empresas, transações com as séries usadas e o mês atual', async () => {
		responder(regras());
		const r = await servico.opcoes(req());
		expect(r.empresas).toEqual([{ valor: 1, texto: '1 - Empresa Demo' }]);
		expect(r.transacoes).toEqual([{ valor: '1/5', filial: 1, codigo: 5, texto: '1/5 - Venda', ent_sai: 'S', series: [1, 3] }]);
		expect(r.series).toEqual([{ valor: '1/1', filial: 1, codigo: 1, texto: '1/1 - Série 1' }]);
		expect(r.inicio_inicial).toMatch(/^\d{4}-\d{2}-01$/);
	});
});

describe('regras do desktop', () => {
	test('saídas pela data de emissão; entradas pela data de entrada; sentido pela transação', async () => {
		responder(regras());
		await servico.consultar(req(), FILTROS);
		let c = consulta(/GROUP BY/);
		expect(c.sql).toMatch(/T\.ENT_SAI = :ent_sai AND N\.DATA_EMISSAO >= :inicio AND N\.DATA_EMISSAO <= :fim/);
		expect(c.replacements.ent_sai).toBe('S');
		expect(c.sql).toMatch(/N\.CANCELADA = 'N' AND S\.GERAR = 'S'/);
		expect(c.sql).toMatch(/MP\.TIPO = 'F'/);
		expect(c.sql).toMatch(/TB\.PROD_SERV = 'P'/);
		mockEstado.executados = [];
		await servico.consultar(req(), { ...FILTROS, tipo: 'e' });
		c = consulta(/GROUP BY/);
		expect(c.sql).toMatch(/N\.DATA_SAIDA_ENTRADA >= :inicio/);
		expect(c.replacements.ent_sai).toBe('E');
	});

	test('sem a base do imposto vale a base combinada; aviso só para item com alíquota sem impostos', async () => {
		responder(regras());
		await servico.consultar(req(), FILTROS);
		const c = consulta(/GROUP BY/);
		expect(c.sql).toMatch(/IF\(COALESCE\(TB\.BASE_PIS, 0\) <> 0, TB\.BASE_PIS, COALESCE\(TB\.BASE_PIS_COFINS, 0\)\)/);
		expect(c.sql).toMatch(/IF\(COALESCE\(TB\.BASE_COFINS, 0\) <> 0, TB\.BASE_COFINS, COALESCE\(TB\.BASE_PIS_COFINS, 0\)\)/);
		expect(c.sql).toMatch(/TB\.CHAVE_MVTO IS NULL AND \(COALESCE\(MP\.ALIQ_PIS, 0\) > 0 OR COALESCE\(MP\.ALIQ_COFINS, 0\) > 0\)/);
	});
});

describe('agrupamento e totais', () => {
	test('por CST: par PIS + COFINS, CST com dois dígitos, descrição, alíquota só quando única e totais', async () => {
		responder(regras({
			grupos: [
				grupo({ grupo: '6|6', cst_pis: '6', cst_cofins: '6', aliq_pis_min: 0, aliq_pis_max: 0, aliq_cofins_min: 0, aliq_cofins_max: 0, total: 500, itens: 2 }),
				grupo({ grupo: '01|01', total: 1000.004, base_pis: 1000, valor_pis: 16.5, base_cofins: 1000, valor_cofins: 76, itens: 3, notas: 2, sem_tributos: 1 }),
				grupo({ grupo: '01|50', cst_cofins: '50', aliq_pis_min: 0.65, total: 200, base_pis: 200, valor_pis: 3.3, base_cofins: 200, valor_cofins: 15.2 }),
			],
			contagem: { notas: 4, notas_sem_tributos: 1 },
		}));
		const r = await servico.consultar(req(), FILTROS);
		expect(r.data.map((l) => l.grupo)).toEqual(['01|01', '01|50', '6|6']);
		const [a, b, c] = r.data;
		expect(a).toMatchObject({ cst_pis: '01', cst_cofins: '01', descricao: 'Operação tributável com alíquota básica', aliq_pis: 1.65, aliq_cofins: 7.6, total: 1000 });
		expect(b.descricao).toBe('PIS: Operação tributável com alíquota básica · COFINS: Crédito: vinculada exclusivamente a receita tributada no mercado interno');
		expect(b.aliq_pis).toBeNull();
		expect(c).toMatchObject({ cst_pis: '06', descricao: 'Operação tributável a alíquota zero' });
		expect(r.totais).toEqual({ total: 1700, base_pis: 1200, valor_pis: 19.8, base_cofins: 1200, valor_cofins: 91.2, itens: 6, sem_tributos: 1, notas: 4 });
		expect(r.itens_sem_tributos).toBe(1);
		expect(r.notas_sem_tributos).toBe(1);
		expect(consulta(/GROUP BY/).sql).toMatch(/GROUP BY CONCAT\(COALESCE\(TRIM\(MP\.CST_PIS\), ''\), '\|', COALESCE\(TRIM\(MP\.CST_COFINS\), ''\)\)/);
	});

	test('por CFOP: ordem numérica e descrição pela regra do CFOP', async () => {
		responder(regras({ grupos: [grupo({ grupo: '5.405', cfop: '5.405', total: 10 }), grupo({ grupo: '5.102', cfop: '5.102', total: 20 })] }));
		const r = await servico.consultar(req(), { ...FILTROS, agrupar: 'cfop' });
		expect(r.data.map((l) => [l.cfop, l.descricao, l.cst_pis])).toEqual([['5.102', 'Venda de mercadoria', ''], ['5.405', 'Venda com ST', '']]);
		expect(consulta(/GROUP BY/).sql).toMatch(/GROUP BY COALESCE\(TRIM\(MP\.CFOP\), ''\)/);
	});
});

describe('itens', () => {
	const ITEM = {
		grupo: '1|1', nota: 7, filial: 1, item: 1, produto: 9, descricao: 'Produto demo', ncm: '2523.29.10', cfop: '5.102', cst_pis: '1', cst_cofins: '1',
		aliq_pis: 1.65, aliq_cofins: 7.6, total: 100, base_pis: 100, valor_pis: 1.65, base_cofins: 100, valor_cofins: 7.6, sem_tributos: 0,
		total_nf: 100, total_produtos: 100, chave_nfe: '', modelo: '55',
	};

	test('de um grupo por CST, paginados, com os dados da nota', async () => {
		responder(regras({ itens: [ITEM], total: 51 }));
		const r = await servico.itens(req(), { ...FILTROS, grupo: '01|01', offset: 50, limit: 9999 });
		const c = consulta(/LIMIT :limite OFFSET :offset/);
		expect(c.sql).toMatch(/AND COALESCE\(TRIM\(MP\.CST_PIS\), ''\) = :grupo_pis AND COALESCE\(TRIM\(MP\.CST_COFINS\), ''\) = :grupo_cofins/);
		expect(c.sql).toMatch(/ORDER BY N\.DATA_EMISSAO, N\.NUMERO_NF, N\.CODIGO, MP\.ITEM/);
		expect(c.replacements).toMatchObject({ grupo_pis: '01', grupo_cofins: '01', limite: 500, offset: 50 });
		expect(r.total).toBe(51);
		expect(r.data[0]).toMatchObject({ grupo: '1|1', nota: 7, numero: '70', data: '2026-11-03', pessoa: 'Cliente Demo', cst_pis: '01', valor_cofins: 7.6, sem_tributos: false });
	});

	test('de um CFOP e, sem grupo, todos os itens (exportação)', async () => {
		responder(regras({ itens: [ITEM] }));
		await servico.itens(req(), { ...FILTROS, agrupar: 'cfop', grupo: '5.102' });
		expect(consulta(/LIMIT :limite/).replacements.grupo_cfop).toBe('5.102');
		mockEstado.executados = [];
		const r = await servico.itens(req(), FILTROS);
		expect(consulta(/LIMIT :limite/).sql).not.toMatch(/:grupo_/);
		expect(r.grupo).toBeNull();
	});
});
