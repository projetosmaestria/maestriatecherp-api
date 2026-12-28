/*
 * Relatório de rateios (GET /relatorio_rateios), sem banco: permissões 102.33/115.21 por natureza, condições do SQL
 * (agrupados, situação, datas, pessoa, visibilidade, empresas), filtro avançado nas duas naturezas, grupos separados,
 * soma diferente do título, ordem e paginação.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), escape: (v) => `'${String(v).replace(/'/g, "''")}'` }));
jest.mock('../../utils/helper.util', () => ({ ehSupervisor: (s) => s === 'S', verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => true) }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => ({ todos: true })),
	condicaoAcesso: jest.fn(() => ''),
}));
jest.mock('../../controllers/financeiro/relatorio_pagamentos', () => ({
	SQL_PAGO: '(IFNULL(ct_pagar.VALOR_PAGO, 0) > 0)',
	acessoPagamentos: jest.fn(async () => ({ regras: [], aviso: null })),
}));
const db = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const modulos = require('../../utils/modulos_cliente');
const receber = require('../../controllers/financeiro/contas_receber');
const pagamentos = require('../../controllers/financeiro/relatorio_pagamentos');
const cat = require('../../controllers/financeiro/relatorio_rateios_filtros');
const ctrl = require('../../controllers/financeiro/relatorio_rateios');

async function chamar(query = {}, fn = ctrl.listar) {
	const res = { statusCode: 200, corpo: null, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	await fn({ query, userId: 7 }, res);
	return res;
}

const linha = (o) => ({
	rateio_id: 1, codigo: 1, filial: 1, empresa_nome: 'Matriz', documento: 'DOC', parcela: 1, pessoa: 10, razao: 'RAZAO', fantasia: 'FANTASIA',
	competencia: '01/2026', data_lancamento: '2026-01-05', vencimento: '2026-01-10', data_pagamento: '1899-12-30', data_perdido: null,
	valor_titulo: '100', valor_pago: '0', baixado: 0, soma_rateio: '100', valor: '60', percentual: '60',
	plano_financeiro: 5, plano_financeiro_nome: 'Energia', centro_custo: 1, centro_custo_nome: 'Loja', projeto: 0, atividade: 0, ...o,
});
const RECEBER = [
	linha({ rateio_id: 11, codigo: 1, documento: 'NF 1', valor: '60' }),
	linha({ rateio_id: 12, codigo: 1, documento: 'NF 1', valor: '40', percentual: '40', centro_custo: 0, centro_custo_nome: null }),
];
const PAGAR = [
	linha({ rateio_id: 21, codigo: 1, documento: 'CT 1', valor: '70', percentual: '70', baixado: 1, data_pagamento: '2026-01-10' }),
	// Título com a soma do rateio (90) diferente do valor (100) e plano que não existe mais
	linha({ rateio_id: 22, codigo: 2, documento: 'CT 2', valor: '90', soma_rateio: '90', plano_financeiro: 99, plano_financeiro_nome: null }),
];

const consultas = () => db.query.mock.calls.filter(([s]) => /ct_rateio ra/.test(s)).map(([s, o]) => ({ sql: s.replace(/\s+/g, ' '), repl: o.replacements }));
const da = (tabela) => consultas().find((c) => c.sql.includes(`JOIN \`teste_financeiro\`.${tabela} `) || c.sql.includes(`.${tabela} ${tabela} ON`));

beforeEach(() => {
	jest.clearAllMocks();
	ctrl._interno.cache.clear();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.permitidas.mockResolvedValue(null);
	modulos.ativo.mockResolvedValue(true);
	receber.condicaoAcesso.mockReturnValue('');
	pagamentos.acessoPagamentos.mockResolvedValue({ regras: [], aviso: null });
	db.query.mockImplementation(async (sql) => (!/ct_rateio ra\b/.test(sql) ? [] : /ra\.RECEBER_ID/.test(sql) ? RECEBER : PAGAR));
});

describe('permissões', () => {
	test('sem a 102.33 e a 115.21: 403 com o caminho das duas, no relatório, nas opções e nos filtros', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		for (const fn of [ctrl.listar, ctrl.opcoes, ctrl.filtros]) {
			const r = await chamar({}, fn);
			expect(r.statusCode).toBe(403);
			expect(r.corpo.message).toMatch(/102\.33.*115\.21/);
		}
		expect(db.query).not.toHaveBeenCalled();
	});

	test('com uma só, mostra só o lado dela', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c === '115.21');
		const r = await chamar();
		expect(r.corpo.naturezas).toEqual(['pagamentos']);
		expect(Object.keys(r.corpo.resumo)).toEqual(['pagamentos']);
		expect(da('ct_receb')).toBeUndefined();
		expect((await chamar({ naturezas: 'recebimentos' })).statusCode).toBe(422);
	});
});

describe('condições', () => {
	test('padrão: sem os títulos agrupados em outro', async () => {
		await chamar();
		expect(da('ct_pagar').sql).toContain('IFNULL(ct_pagar.AGRUP_DESTINO, 0) = 0');
		expect(da('ct_receb').sql).toContain('IFNULL(ct_receb.AGRUP_DESTINO, 0) = 0');
	});

	test('só os agrupados e todos', async () => {
		await chamar({ titulos: 'originais' });
		expect(da('ct_pagar').sql).toContain('ct_pagar.AGRUP_DESTINO > 0');
		db.query.mockClear();
		await chamar({ titulos: 'todos' });
		expect(da('ct_pagar').sql.split(' WHERE ').pop()).not.toContain('AGRUP_DESTINO');
	});

	test('período, situação, visibilidade e empresas', async () => {
		filiais.permitidas.mockResolvedValue([1, 3]);
		receber.condicaoAcesso.mockReturnValue(' AND ct_receb.VENDEDOR IN (7)');
		pagamentos.acessoPagamentos.mockResolvedValue({ regras: ["ct_pagar.LIBERADO_PAGAMENTO = 'S'"], aviso: null });
		await chamar({ tipo_data: 'vencimento', data_inicial: '2026-01-01', data_final: '2026-01-31', situacao: 'abertos' });
		expect(da('ct_pagar').repl).toEqual({ ini: '2026-01-01', fim: '2026-01-31' });
		expect(da('ct_pagar').sql).toContain('ct_pagar.VENCIMENTO >= :ini AND ct_pagar.VENCIMENTO <= :fim AND NOT (IFNULL(ct_pagar.VALOR_PAGO, 0) > 0)');
		expect(da('ct_pagar').sql).toContain("ct_pagar.FILIAL IN (1,3)");
		expect(da('ct_pagar').sql).toContain("ct_pagar.LIBERADO_PAGAMENTO = 'S'");
		expect(da('ct_receb').sql).toContain('ct_receb.VENDEDOR IN (7)');
		expect((await chamar({ filial: '2' })).statusCode).toBe(403);
		expect((await chamar({ data_inicial: '2026-02-01', data_final: '2026-01-01' })).statusCode).toBe(422);
	});

	test('só o fornecedor escolhido deixa só os pagamentos dele', async () => {
		const r = await chamar({ fornecedor: '10' });
		expect(r.corpo.naturezas).toEqual(['pagamentos']);
		expect(da('ct_pagar').repl.pessoa).toBe(10);
	});

	test('sem ver a origem dos pagamentos: o aviso fala só dos pagamentos', async () => {
		pagamentos.acessoPagamentos.mockResolvedValue({ regras: ['1 = 0'], aviso: 'Sem permissão, por isso nenhum título aparece.' });
		expect((await chamar()).corpo.aviso).toBe('Sem permissão, por isso nenhum pagamento aparece.');
	});

	test('usuário sem empresa: aviso', async () => {
		filiais.permitidas.mockResolvedValue([]);
		const r = await chamar();
		expect(r.corpo.aviso).toMatch(/Liberação de filial/);
		expect(da('ct_pagar').sql).toContain('FILIAL IN (-1)');
	});
});

describe('filtro avançado', () => {
	const filtro = (...itens) => JSON.stringify({ op: 'E', itens });

	test('mesmas chaves e tipos nas duas naturezas', () => {
		const [a, b] = [cat.camposDe('recebimentos'), cat.camposDe('pagamentos')];
		expect(Object.keys(a)).toEqual(Object.keys(b));
		for (const k of Object.keys(a)) expect(a[k].tipo).toBe(b[k].tipo);
	});

	test('plano da linha do rateio e soma diferente do título, com o SQL de cada natureza', async () => {
		await chamar({ avancado: filtro({ campo: 'plano_financeiro', operador: 'em', valor: [5] }, { campo: 'rateio_diferente', operador: 'sim' }) });
		expect(da('ct_pagar').sql).toContain("(ra.PLANO_ID IN ('5'))");
		expect(da('ct_pagar').sql).toContain('rs.PAGAR_ID = ct_pagar.CODIGO');
		expect(da('ct_receb').sql).toContain('rs.RECEBER_ID = ct_receb.CODIGO');
	});

	test('campo desconhecido e projeto sem o módulo: 422', async () => {
		expect((await chamar({ avancado: filtro({ campo: 'xx', operador: 'em', valor: [1] }) })).statusCode).toBe(422);
		modulos.ativo.mockResolvedValue(false);
		expect((await chamar({ avancado: filtro({ campo: 'projeto', operador: 'em', valor: [1] }) })).statusCode).toBe(422);
		const r = await chamar({ agrupar: 'projeto', colunas: 'titulo,projeto,valor' });
		expect(r.corpo.agrupar).toBe('nenhum');
		expect(r.corpo.colunas).not.toContain('projeto');
	});
});

describe('resultado', () => {
	test('totais separados, título contado uma vez e o que não fecha marcado', async () => {
		const { corpo } = await chamar();
		expect(corpo.resumo.recebimentos).toEqual({ titulos: 1, linhas: 2, valor: 100, diferentes: 0 });
		expect(corpo.resumo.pagamentos).toEqual({ titulos: 2, linhas: 2, valor: 160, diferentes: 1 });
		expect(corpo.data.map((t) => t.linha)).toEqual(['R11', 'R12', 'P21', 'P22']);
		expect(corpo.data.find((t) => t.linha === 'P22')).toMatchObject({ diferente: true, situacao: 'aberto', plano_financeiro_nome: 'Plano 99', data_pagamento: null });
		expect(corpo.data.find((t) => t.linha === 'P21')).toMatchObject({ diferente: false, situacao: 'baixado' });
	});

	test('sintético: um grupo por natureza, "(Sem ...)" no fim, sem somar o percentual', async () => {
		const { corpo } = await chamar({ tipo: 'sintetico', agrupar: 'centro_custo' });
		expect(corpo.data.map((g) => [g.natureza, g.nome, g.valor, g.participacao])).toEqual([
			['recebimentos', 'Loja', 60, 60], ['recebimentos', '(Sem centro de custo)', 40, 40], ['pagamentos', 'Loja', 160, 100],
		]);
		expect(corpo.data[0].percentual).toBeUndefined();
		const desc = await chamar({ tipo: 'sintetico', agrupar: 'centro_custo', ordem: 'valor', direcao: 'asc' });
		expect(desc.corpo.data.map((g) => g.valor)).toEqual([40, 60, 160]);
	});

	test('página com o subtotal dos grupos que aparecem nela, busca e só o total', async () => {
		const p = await chamar({ agrupar: 'plano_financeiro', limit: '1', offset: '2' });
		expect(p.corpo.total).toBe(4);
		expect(Object.keys(p.corpo.subtotais)).toEqual(['pagamentos|5']);
		expect((await chamar({ texto: 'ct 2' })).corpo.resumo.pagamentos.valor).toBe(90);
		expect((await chamar({ somente_total: '1' })).corpo).toEqual({ total: 4 });
	});

	test('nome fantasia em destaque quando pedido', async () => {
		expect((await chamar({ nome: 'F' })).corpo.data[0]).toMatchObject({ pessoa_nome: 'FANTASIA', pessoa_sub: 'RAZAO' });
	});
});
