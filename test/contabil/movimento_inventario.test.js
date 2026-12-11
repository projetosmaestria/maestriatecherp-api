/*
 * Testes da Movimentação de produtos do inventário (services/contabil/movimento_inventario.js e
 * controllers/contabil/movimento_inventario.js), sem banco:
 *   - permissão 096.05 nas três rotas (403 com o caminho);
 *   - filtros com a lista completa (422) e empresa não liberada;
 *   - inventário base encerrado: período a partir do dia seguinte, quantidade do inventário e filtro de notas da
 *     geração (CFOP do inventário, série que gera, item não cancelado, TIPO F);
 *   - saldo acumulado nota a nota a partir do inventário; relatório completo (com_notas) e notas de um produto
 *     (obrigatório, 404 sem o produto).
 * Rodar: npx jest test/contabil/movimento_inventario
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = { executados: [], liberadas: null, permissoes: new Set(['096.05']) };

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
const servico = require('../../services/contabil/movimento_inventario');
const controller = require('../../controllers/contabil/movimento_inventario');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const amanha = new Date(Date.now() + 86400000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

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

const produtoLinha = (dados = {}) => ({
	produto: 21, num_fabricante: '789', num_original: 'REF-21', descricao: 'Alicate universal', tipo: 1, unidade: 'UN', fator_qtde: 1,
	qtde_inventario: 10, custo_inventario: 22.1, notas: 2, entradas: 5, saidas: 3, saldo: 12, ...dados,
});
const nota = (dados = {}) => ({
	produto: 21, chave: 92, item: 1, data: '2026-01-05', numero_nf: 1021, serie: 'NF', transacao: 4, transacao_nome: 'Venda', ent_sai: 'S',
	cli_for: 'Cliente Demo', tipo_cli_for: 'C', cfop: '5.102', setor: 1, setor_nome: 'Loja', responsavel: 'Carla', quantidade: -3, custo_fiscal: 22.1, ...dados,
});

const regras = ({ empresa = [{ filial: 1, nome: 'Empresa Demo', casas: 2 }], base = [{ id: 3, codigo: 3, data_final: '2025-11-30' }], linhas = [produtoLinha()], notas = [] } = {}) => [
	[/FROM empresas e WHERE e\.FILIAL = :filial/, empresa],
	[/FROM inventarios WHERE FILIAL = :filial AND SITUACAO = 'E'/, base],
	[/FROM demo_publico\.regras_cfop/, [{ cfop: '102', ent_sai: 'E' }, { cfop: '102', ent_sai: 'S' }]],
	[/^SELECT COUNT\(\*\) total/, [{ total: linhas.length, negativos: linhas.filter((l) => l.saldo < 0).length }]],
	[/^SELECT x\.\*/, linhas],
	[/^SELECT M\.PRODUTO produto, M\.CHAVE_MVTO chave/, (t, r) => notas.filter((n) => !r.produtos_notas || r.produtos_notas.includes(n.produto))],
	[/FROM empresas e WHERE e\.FILIAL > 0/, [{ filial: 1, nome: 'Empresa Demo', casas: 2 }]],
];

beforeEach(() => {
	jest.clearAllMocks();
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['096.05']);
});

describe('regras puras', () => {
	test('saldo acumulado nota a nota a partir da quantidade do inventário, arredondado nas casas da empresa', () => {
		const r = servico.comSaldo(10, [{ quantidade: -3 }, { quantidade: 5.005 }, { quantidade: -0.001 }], 2);
		expect(r.map((x) => x.saldo)).toEqual([7, 12.01, 12]);
	});

	test('ordenação aceita só os campos do relatório', () => {
		expect(servico.ordenacao(JSON.stringify([{ campo: 'saldo', ordem: 'desc' }]))).toBe('x.saldo DESC, x.descricao ASC, x.produto ASC');
		expect(servico.ordenacao(JSON.stringify([{ campo: 'P.SENHA; DROP', ordem: 'asc' }]))).toBe('x.descricao ASC, x.produto ASC');
	});
});

describe('permissão 096.05', () => {
	test.each(['index', 'notas', 'opcoes'])('%s sem 096.05 responde 403 com o caminho', async (rota) => {
		mockEstado.permissoes = new Set();
		responder(regras());
		const res = resposta();
		await controller[rota](req({ filial: 1, data: hoje, tipos: '1', produto: 21 }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('096.05');
		expect(res.corpo.message).toMatch(/096 - Inventários &gt; Marcar Relatórios \(096\.05\)/);
		expect(principal.query).not.toHaveBeenCalled();
	});
});

describe('filtros', () => {
	test('lista todos os problemas numa resposta só (422)', async () => {
		responder(regras());
		const res = resposta();
		await controller.index(req({ data: amanha }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual([
			'Escolha a empresa.',
			'A data não pode ser posterior à data de hoje.',
			'Marque ao menos um tipo de produto (ou escolha o produto).',
		]);
	});

	test('empresa não liberada ao usuário é recusada', async () => {
		mockEstado.liberadas = [2];
		responder(regras());
		const res = resposta();
		await controller.index(req({ filial: 1, data: hoje, tipos: '1' }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros[0]).toMatch(/não está liberada para você/);
	});

	test('opções só com as empresas liberadas', async () => {
		mockEstado.liberadas = [1];
		responder(regras());
		const res = resposta();
		await controller.opcoes(req(), res);
		expect(res.statusCode).toBe(200);
		expect(consulta(/FROM empresas e WHERE e\.FILIAL > 0/).sql).toMatch(/AND e\.FILIAL IN \(1\)/);
		expect(res.corpo.empresas[0]).toMatchObject({ filial: 1, texto: '1 - Empresa Demo' });
	});
});

describe('relatório', () => {
	test('parte do último inventário encerrado: período a partir do dia seguinte e filtro de notas da geração', async () => {
		responder(regras());
		const res = resposta();
		await controller.index(req({ filial: 1, data: '2026-01-31', tipos: '1,7' }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ total: 1, inventario: { codigo: 3 }, periodo: { inicio: '2025-12-01', fim: '2026-01-31' }, periodo_texto: '01/12/2025 até 31/01/2026' });
		const linhas = consulta(/^SELECT x\.\*/);
		expect(linhas.replacements).toMatchObject({ filial: 1, inicio: '2025-12-01', fim: '2026-01-31', anterior: 3, tipos: [1, 7] });
		expect(linhas.sql).toMatch(/S\.GERAR = 'S' AND M\.CANCELADA = 'N'/);
		expect(linhas.sql).toMatch(/SUBSTR\(M\.CFOP, -3\) IN \(:cfops_e\)/);
		expect(linhas.sql).toMatch(/M\.TIPO = 'F'/);
		expect(linhas.sql).toMatch(/it\.INVENTARIO = :anterior/);
		// Sem "exibir sem movimento", fica fora o produto sem inventário e sem nota
		expect(linhas.sql).toMatch(/\(x\.qtde_inventario <> 0 OR x\.notas > 0\)/);
		expect(res.corpo.data[0]).toMatchObject({ produto: 21, tipo_nome: expect.any(String), saldo: 12 });
		expect(res.corpo.data[0].movimentos).toBeUndefined();
	});

	test('sem inventário encerrado: todas as notas até a data', async () => {
		responder(regras({ base: [] }));
		const res = resposta();
		await controller.index(req({ filial: 1, data: '2026-01-31', tipos: '1', sem_movimento: 'S', situacao: 'negativo' }), res);
		expect(res.corpo.inventario).toBeNull();
		expect(res.corpo.periodo_texto).toMatch(/sem inventário encerrado anterior/);
		const linhas = consulta(/^SELECT x\.\*/);
		expect(linhas.replacements).toMatchObject({ inicio: servico.INICIO_SEM_INVENTARIO, anterior: 0 });
		expect(linhas.sql).toMatch(/\) x WHERE x\.saldo < 0 ORDER BY/);
	});

	test('relatório completo (com_notas, limit=0): notas de cada produto com o saldo acumulado', async () => {
		responder(regras({
			linhas: [produtoLinha(), produtoLinha({ produto: 22, descricao: 'Martelo', qtde_inventario: 0, notas: 0, entradas: 0, saidas: 0, saldo: 4 })],
			notas: [nota({ quantidade: 5, ent_sai: 'E', tipo_cli_for: 'F' }), nota({ chave: 93, quantidade: -3, custo_fiscal: null })],
		}));
		const res = resposta();
		await controller.index(req({ filial: 1, data: '2026-01-31', tipos: '1', limit: '0', com_notas: '1' }), res);
		const [alicate, martelo] = res.corpo.data;
		expect(alicate.movimentos.map((m) => m.saldo)).toEqual([15, 12]);
		expect(alicate.movimentos[0]).toMatchObject({ tipo_cli_for: 'fornecedor', cfop: '5102' });
		expect(alicate.movimentos[1]).toMatchObject({ tipo_cli_for: 'cliente', custo_fiscal: null });
		expect(martelo.movimentos).toEqual([]);
		// Sem paginação: as notas vêm do filtro inteiro, não de uma lista de produtos
		expect(consulta(/^SELECT M\.PRODUTO produto, M\.CHAVE_MVTO chave/).replacements.produtos_notas).toBeUndefined();
	});
});

describe('notas de um produto', () => {
	test('produto obrigatório (422)', async () => {
		responder(regras());
		const res = resposta();
		await controller.notas(req({ filial: 1, data: hoje }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toBe('Informe o produto.');
	});

	test('produto que não existe (404)', async () => {
		responder(regras({ linhas: [] }));
		const res = resposta();
		await controller.notas(req({ filial: 1, data: hoje, produto: 999 }), res);
		expect(res.statusCode).toBe(404);
	});

	test('notas do período com o saldo a partir do inventário', async () => {
		responder(regras({ notas: [nota({ quantidade: 5, ent_sai: 'E' }), nota({ chave: 93, quantidade: -3 })] }));
		const res = resposta();
		await controller.notas(req({ filial: 1, data: '2026-01-31', produto: 21, unidade: 'saida' }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.produto).toMatchObject({ produto: 21, qtde_inventario: 10 });
		expect(res.corpo.movimentos.map((m) => m.saldo)).toEqual([15, 12]);
		expect(res.corpo).toMatchObject({ movimentos_total: 2, unidade: 'saida', inventario: { codigo: 3 } });
		const notas = consulta(/^SELECT M\.PRODUTO produto, M\.CHAVE_MVTO chave/);
		expect(notas.replacements.produtos_notas).toEqual([21]);
		expect(notas.sql).toMatch(/UP\.PADR_SAI = 'S'/);
	});
});
