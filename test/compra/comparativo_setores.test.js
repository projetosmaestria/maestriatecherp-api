/*
 * Testes do Estoque comparativo entre setores (services/estoque/comparativo_setores.js e
 * controllers/compra/comparativo_setores.js), sem banco: saldo a transferir como o desktop (menor entre as saídas do
 * destino e o estoque real da origem, nunca negativo), produtos já transferidos, situação do estoque da origem,
 * unidade de exibição, filtros, permissão 051.02 e setores não liberados.
 * Rodar: npx jest test/compra/comparativo_setores
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S' }));
jest.mock('../../controllers/compra/planilha_estoque', () => ({
	setoresLiberados: jest.fn(), casasDecimais: jest.fn(async () => ({ quantidade: 3, unitario: 2 })),
}));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({
	estoqueReal: { lerFormula: jest.fn(), calcularPosicao: jest.fn() },
}));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const planilha = require('../../controllers/compra/planilha_estoque');
const { estoqueReal } = require('../../controllers/compra/movimentacao_estoque');
const servico = require('../../services/estoque/comparativo_setores');
const controller = require('../../controllers/compra/comparativo_setores');

const filtros = (extra = {}) => ({ ...controller.lerFiltros({ origem: '1', destino: '2', data_inicial: '2026-09-01', data_final: '2026-09-30' }), ...extra });
const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const posicao = (atual, venda, real, noSetor = true) => ({ estoque_atual: atual, estoque_real: real, componentes: { estoque_geral: atual, venda }, no_setor: noSetor });

/*
 * Base fictícia: o destino (2) vendeu/transferiu 4 produtos no período.
 *   10 Parafuso: saiu 30, origem tem real 100           -> transfere 30
 *   11 Porca:    saiu 50, origem tem real 20            -> transfere 20 (limitado à origem)
 *   12 Arruela:  saiu 8,  origem com real -5 (negativo) -> 0
 *   13 Rebite:   saiu 12, já transferido 12 da origem   -> só aparece com "incluir já transferidos"
 */
function prepararBanco() {
	db.query.mockImplementation(async (sql) => {
		if (sql.includes('FROM dp_principal.mvto_produtos')) return [
			{ produto: 10, quantidade: 30 }, { produto: 11, quantidade: 50 }, { produto: 12, quantidade: 8 }, { produto: 13, quantidade: 12 },
		];
		if (sql.includes('FROM dp_principal.movinterno')) return [{ produto: 13, quantidade: 12 }];
		if (sql.includes('FROM dp_publico.cad_prod')) return [
			{ produto: 10, descricao: 'Parafuso', identificacao_1: 'PF-1', ativo: 'S', unidade_base: 'UN', unidade_saida: 'CX', fator_saida: 10 },
			{ produto: 11, descricao: 'Porca', identificacao_1: '', ativo: 'S', unidade_base: 'UN', unidade_saida: 'UN', fator_saida: 1 },
			{ produto: 12, descricao: 'Arruela', identificacao_1: 'AR', ativo: 'N', unidade_base: 'UN', unidade_saida: null, fator_saida: null },
			{ produto: 13, descricao: 'Rebite', identificacao_1: '', ativo: 'S', unidade_base: 'UN', unidade_saida: 'UN', fator_saida: 1 },
		];
		throw new Error(`consulta inesperada: ${sql.slice(0, 80)}`);
	});
	estoqueReal.lerFormula.mockResolvedValue({ componentes: [{ chave: 'estoque_geral', ativo: true }, { chave: 'venda', ativo: true, sinal: -1 }] });
	estoqueReal.calcularPosicao.mockImplementation(async (f) => (f.setores[0] === 1
		? new Map([[10, posicao(110, 10, 100)], [11, posicao(20, 0, 20)], [12, posicao(-5, 0, -5)], [13, posicao(40, 0, 40)]])
		: new Map([[10, posicao(5, 2, 3)], [11, posicao(0, 0, 0)]])));
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	planilha.setoresLiberados.mockResolvedValue([
		{ codigo: 1, nome: 'Depósito', filial: 1, empresa: 'Matriz', ativo: true, compoe_atual: true },
		{ codigo: 2, nome: 'Loja', filial: 1, empresa: 'Matriz', ativo: true, compoe_atual: true },
	]);
	prepararBanco();
});

describe('leitura e conferência dos filtros', () => {
	test('padrões: todas as situações, unidade base, sem zerados nem já transferidos', () => {
		const f = controller.lerFiltros({});
		expect(f).toMatchObject({ situacao: 'todas', unidade: 'base', exibir_zero: false, incluir_transferidos: false, origem: 0, destino: 0 });
		expect(f.data_inicial.slice(8)).toBe('01');
		expect(f.data_inicial.slice(0, 7)).toBe(f.data_final.slice(0, 7));
	});

	test('valores inválidos voltam ao padrão', () => {
		const f = controller.lerFiltros({ situacao: 'xpto', unidade: 'caixa', origem: '1a', destino: '-2', data_inicial: '2026-02-30', exibir_zero: 's' });
		expect(f).toMatchObject({ situacao: 'todas', unidade: 'base', origem: 0, destino: 0, exibir_zero: true });
		expect(f.data_inicial).not.toBe('2026-02-30');
	});

	test('setores obrigatórios e diferentes, período válido e até 2 anos', () => {
		expect(controller.conferirFiltros(filtros({ origem: 0 }))).toMatch(/setor de origem e o setor de destino/);
		expect(controller.conferirFiltros(filtros({ destino: 1 }))).toMatch(/não pode ser igual/);
		expect(controller.conferirFiltros(filtros({ data_inicial: '2026-10-01' }))).toMatch(/data inicial/);
		expect(controller.conferirFiltros(filtros({ data_inicial: '2024-01-01' }))).toMatch(/2 anos/);
		expect(controller.conferirFiltros(filtros())).toBeNull();
	});

	test('paginação: limite de 500 e -1 para exportar tudo', () => {
		expect(controller.lerPaginacao({ limit: '9999', offset: '20' })).toEqual({ limit: 500, offset: 20 });
		expect(controller.lerPaginacao({ limit: '-1', offset: '20' })).toEqual({ limit: -1, offset: 0 });
	});
});

describe('cálculo', () => {
	test('saldo a transferir: menor entre as saídas e o estoque real da origem, nunca negativo', () => {
		expect(servico.saldoATransferir(30, 100)).toBe(30);
		expect(servico.saldoATransferir(50, 20)).toBe(20);
		expect(servico.saldoATransferir(8, -5)).toBe(0);
		expect(servico.saldoATransferir(8, 0)).toBe(0);
	});

	test('padrão: só produtos com saldo a transferir, sem os já transferidos, em ordem de descrição', async () => {
		const { linhas, com_saida } = await servico.apurar(filtros());
		expect(com_saida).toBe(4);
		expect(linhas.map((l) => [l.descricao, l.a_transferir])).toEqual([['Parafuso', 30], ['Porca', 20]]);
		const p = linhas[0];
		expect(p.destino).toEqual({ atual: 5, pedidos: 2, real: 3 });
		expect(p.origem).toEqual({ atual: 110, pedidos: 10, real: 100, cadastrado: true });
		expect(p.unidade).toBe('UN');
	});

	test('exibir saldo zero traz o produto com origem negativa; incluir já transferidos traz o transferido', async () => {
		const comZero = await servico.apurar(filtros({ exibir_zero: true }));
		expect(comZero.linhas.map((l) => l.produto)).toEqual([12, 10, 11]);
		expect(comZero.linhas[0]).toMatchObject({ a_transferir: 0, ativo: false, situacao_origem: 'negativo' });

		const todos = await servico.apurar(filtros({ exibir_zero: true, incluir_transferidos: true }));
		const rebite = todos.linhas.find((l) => l.produto === 13);
		expect(rebite).toMatchObject({ transferido: 12, a_transferir: 12 });
		expect(servico.totais(todos.linhas)).toEqual({ produtos: 4, com_saldo: 3, sem_cadastro_origem: 0, ja_transferidos: 1 });
	});

	test('produto que não está no setor de origem aparece zerado e marcado', async () => {
		estoqueReal.calcularPosicao.mockImplementation(async (f) => (f.setores[0] === 1 ? new Map([[10, posicao(110, 0, 100)]]) : new Map()));
		const { linhas } = await servico.apurar(filtros({ exibir_zero: true }));
		const porca = linhas.find((l) => l.produto === 11);
		expect(porca.origem).toEqual({ atual: 0, pedidos: 0, real: 0, cadastrado: false });
		expect(porca.a_transferir).toBe(0);
	});

	test('situação do estoque atual da origem filtra depois do cálculo', async () => {
		const { linhas } = await servico.apurar(filtros({ exibir_zero: true, situacao: 'negativo' }));
		expect(linhas.map((l) => l.produto)).toEqual([12]);
	});

	test('unidade padrão de saída divide todas as quantidades pelo fator', async () => {
		const { linhas } = await servico.apurar(filtros({ unidade: 'saida' }));
		const p = linhas.find((l) => l.produto === 10);
		expect(p).toMatchObject({ unidade: 'CX', fator: 10, saidas: 3, a_transferir: 3 });
		expect(p.origem.real).toBe(10);
	});

	test('busca por descrição sem acento, identificação e código', async () => {
		expect((await servico.apurar(filtros({ texto: 'PF-1' }))).linhas.map((l) => l.produto)).toEqual([10]);
		expect((await servico.apurar(filtros({ texto: '11' }))).linhas.map((l) => l.produto)).toEqual([11]);
	});

	test('posição pelo setor inteiro e só com as partes da fórmula e os pedidos de venda', async () => {
		await servico.apurar(filtros());
		expect(estoqueReal.calcularPosicao).toHaveBeenCalledTimes(2);
		const [f, , opcoes] = estoqueReal.calcularPosicao.mock.calls[0];
		expect(f.produtos).toEqual([]);
		expect(opcoes).toEqual({ somenteFormula: true, extras: ['venda'] });
	});

	test('saídas: só faturamento e transferência de saída, sem cancelados, pelo índice de data', async () => {
		await servico.apurar(filtros());
		const [sql, { replacements }] = db.query.mock.calls.find(([s]) => s.includes('mvto_produtos'));
		expect(sql).toMatch(/FORCE INDEX \(DATA_MVTO\)/);
		expect(sql).toMatch(/m\.ENT_SAI = 'S' AND m\.CANCELADA = 'N'/);
		expect(replacements).toMatchObject({ destino: 2, tipos: ['F', 'T'], data_inicial: '2026-09-01', data_final: '2026-09-30' });
	});

	test('base sem o índice de data (erro 1176): repete sem a dica', async () => {
		const original = db.query.getMockImplementation();
		db.query.mockImplementation(async (sql, o) => {
			if (sql.includes('FORCE INDEX')) { const e = new Error('Key does not exist'); e.original = { errno: 1176 }; throw e; }
			return original(sql, o);
		});
		const { linhas } = await servico.apurar(filtros());
		expect(linhas).toHaveLength(2);
	});

	test('sem saídas no destino não calcula estoque', async () => {
		db.query.mockImplementation(async () => []);
		const r = await servico.apurar(filtros());
		expect(r).toEqual({ linhas: [], com_saida: 0 });
		expect(estoqueReal.calcularPosicao).not.toHaveBeenCalled();
	});
});

describe('rotas', () => {
	test('sem a permissão 051.02: 403 com o caminho da liberação', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.index({ query: { origem: '1', destino: '2' }, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('051.02');
		expect(helper.verificarPermissao).toHaveBeenCalledWith('051.02', 5);
	});

	test('filtros inválidos: 400 antes de consultar', async () => {
		const res = resposta();
		await controller.index({ query: { origem: '1', destino: '1' } }, res);
		expect(res.statusCode).toBe(400);
		expect(db.query).not.toHaveBeenCalled();
	});

	test('setor não liberado: 403', async () => {
		const res = resposta();
		await controller.index({ query: { origem: '1', destino: '9', data_inicial: '2026-09-01', data_final: '2026-09-30' } }, res);
		expect(res.statusCode).toBe(403);
		expect(db.query).not.toHaveBeenCalled();
	});

	test('listagem paginada com totais do filtro e contexto dos setores', async () => {
		const res = resposta();
		await controller.index({ query: { origem: '1', destino: '2', data_inicial: '2026-09-01', data_final: '2026-09-30', limit: '1', offset: '1' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(2);
		expect(res.corpo.data.map((l) => l.produto)).toEqual([11]);
		expect(res.corpo.totais).toMatchObject({ produtos: 2, com_saldo: 2, com_saida: 4 });
		expect(res.corpo.contexto.origem).toMatchObject({ codigo: 1, nome: 'Depósito' });
		expect(res.corpo.contexto.destino).toMatchObject({ codigo: 2, nome: 'Loja' });
	});

	test('opções: setores liberados, situações, unidades, padrões e limites', async () => {
		const res = resposta();
		await controller.opcoes({ query: {} }, res);
		expect(res.corpo.setores.map((s) => s.codigo)).toEqual([1, 2]);
		expect(Object.keys(res.corpo.situacoes)).toEqual(['todas', 'negativo', 'positivo', 'zerado']);
		expect(Object.keys(res.corpo.unidades)).toEqual(['base', 'saida']);
		expect(res.corpo.limites.dias_periodo).toBe(731);
	});
});
