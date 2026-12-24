/*
 * Testes do relatório Comissão sobre montagem (services/estoque/comissao_montagem.js e
 * controllers/compra/comissao_montagem.js), sem banco: regra de cálculo do fr3 (valor da tabela e lote grande),
 * filtros do desktop no WHERE, subtotais por agrupamento, permissão 063.05, setor não liberado e limite de linhas.
 * Rodar: npx jest test/compra/comissao_montagem
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/estoque/comissao_montagem');
const controller = require('../../controllers/compra/comissao_montagem');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const PERIODO = { data_inicial: '2026-10-01', data_final: '2026-10-31' };
const linhaBanco = (extra = {}) => ({
	id: 1, lote: 10, item: 1, responsavel: 7, responsavel_nome: 'ANA', apelido: 'ANA', produto: 5, descricao: 'MESA', grupo: 3, subgrupo: 1,
	unidade: 'UN', data_abertura: '2026-10-01', data_fechamento: '2026-10-02', situacao: 'F', setor: 2, setor_nome: 'MONTAGEM', filial: 1,
	num_div: 1, qtde: 10, produzido: 10, valor_tabela: 2.5, ...extra,
});

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.permitidas.mockResolvedValue(null);
	filiais.condicao.mockResolvedValue('');
});

describe('cálculo da comissão (fr3)', () => {
	test('produto comum: produzido × valor da tabela; sem tabela vale 0 e marca sem valor', () => {
		expect(servico.calcularComissao({ produzido: 10, num_div: 2, grupo: 3, subgrupo: 1, valor_tabela: 2.5 }))
			.toMatchObject({ qtde_creditada: 10, valor_unitario: 2.5, comissao: 25, lote_grande: false, sem_valor: false });
		expect(servico.calcularComissao({ produzido: 10, num_div: 1, grupo: 3, subgrupo: 1, valor_tabela: null }))
			.toMatchObject({ valor_unitario: 0, comissao: 0, sem_valor: true });
	});

	test('lote grande (grupo 1, subgrupo 2, 250 ou mais) com vários responsáveis: divide e usa 1,82', () => {
		const c = servico.calcularComissao({ produzido: 375, num_div: 2, grupo: 1, subgrupo: 2, valor_tabela: 3 });
		expect(c).toMatchObject({ qtde_creditada: 187.5, valor_unitario: 1.82, lote_grande: true, sem_valor: false });
		expect(c.comissao).toBeCloseTo(341.25, 6);
	});

	test('lote grande com um responsável: quantidade inteira e o valor da tabela', () => {
		expect(servico.calcularComissao({ produzido: 300, num_div: 1, grupo: 1, subgrupo: 2, valor_tabela: 2 }))
			.toMatchObject({ qtde_creditada: 300, valor_unitario: 2, comissao: 600, lote_grande: true });
	});

	test('grupo 1, subgrupo 2 abaixo de 250 segue a regra comum (sem dividir)', () => {
		expect(servico.calcularComissao({ produzido: 249, num_div: 3, grupo: 1, subgrupo: 2, valor_tabela: 1 }))
			.toMatchObject({ qtde_creditada: 249, valor_unitario: 1, lote_grande: false });
	});
});

describe('filtros', () => {
	test('padrões do desktop: data de finalização, todas as situações, agrupado por lote', () => {
		const f = controller.lerFiltros(PERIODO);
		expect(f).toMatchObject({ periodo: 'finalizacao', situacao: 'todos', agrupar: 'lote', produto: 0, setor: 0, responsavel: 0, lote: 0 });
	});

	test('período obrigatório, datas válidas e em ordem', () => {
		expect(() => controller.lerFiltros({})).toThrow('Informe a data inicial');
		expect(() => controller.lerFiltros({ data_inicial: '2026-02-30', data_final: '2026-03-01' })).toThrow('Informe a data inicial');
		expect(() => controller.lerFiltros({ data_inicial: '2026-03-02', data_final: '2026-03-01' })).toThrow('depois da data final');
	});

	test('valores inválidos voltam ao padrão', () => {
		const f = controller.lerFiltros({ ...PERIODO, periodo: 'x', situacao: 'Z', agrupar: 'cliente', produto: '12a', lote: '-3' });
		expect(f).toMatchObject({ periodo: 'finalizacao', situacao: 'todos', agrupar: 'lote', produto: 0, lote: 0 });
	});

	test('WHERE com os filtros do desktop e parâmetros nomeados', () => {
		const { where, params } = servico.montarCondicoes({ ...controller.lerFiltros({ ...PERIODO, periodo: 'abertura', situacao: 'A', produto: '5', setor: '2', responsavel: '7', lote: '10' }), condicaoVisivel: ' AND X' });
		expect(where).toBe('a.DATA_ABERTURA BETWEEN :data_inicial AND :data_final AND a.SITUACAO = :situacao AND c.PRODUTO = :produto AND a.ORIGEM = :setor AND b.ID_RESPONSAVEL = :responsavel AND b.LOTE = :lote AND X');
		expect(params).toEqual({ ...PERIODO, situacao: 'A', produto: 5, setor: 2, responsavel: 7, lote: 10 });
	});

	test('visibilidade pela empresa do setor; lote sem setor para todos', async () => {
		filiais.permitidas.mockResolvedValueOnce([1, 3]);
		expect(await controller.condicaoVisivel({})).toBe(' AND (a.ORIGEM = 0 OR s.FILIAL IN (1,3))');
		filiais.permitidas.mockResolvedValueOnce([]);
		expect(await controller.condicaoVisivel({})).toBe(' AND a.ORIGEM = 0');
	});
});

describe('subtotais', () => {
	const linhas = [
		servico.montarLinha(linhaBanco({ id: 1, item: 1, responsavel: 7, num_div: 2, produzido: 10 })),
		servico.montarLinha(linhaBanco({ id: 2, item: 1, responsavel: 8, responsavel_nome: 'BIA', num_div: 2, produzido: 10 })),
		servico.montarLinha(linhaBanco({ id: 3, lote: 11, item: 1, responsavel: 7, produzido: 4, valor_tabela: null })),
	];

	test('por lote: produzido de cada produto do lote uma vez só; comissão de todas as linhas', () => {
		const { grupos, totais } = servico.totalizar(linhas, 'lote');
		expect(grupos.map((g) => [g.chave, g.registros, g.produzido, g.comissao])).toEqual([['l10', 2, 10, 50], ['l11', 1, 4, 0]]);
		expect(totais).toMatchObject({ registros: 3, grupos: 2, lotes: 2, produzido: 14, comissao: 50, sem_valor: 1 });
	});

	test('por responsável: quantidade creditada de cada linha', () => {
		const { grupos } = servico.totalizar(linhas, 'responsavel');
		expect(grupos.map((g) => [g.chave, g.produzido, g.comissao])).toEqual([['r7', 14, 25], ['r8', 10, 25]]);
	});
});

describe('controller', () => {
	test('sem 063.05: 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.index({ query: PERIODO, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('063.05');
		expect(db.query).not.toHaveBeenCalled();
	});

	test('sem período: 422', async () => {
		const res = resposta();
		await controller.index({ query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
	});

	test('setor de empresa não liberada: 403', async () => {
		db.query.mockResolvedValueOnce([{ codigo: 2, nome: 'MONTAGEM', filial: 1, ativo: 'S' }]);
		const res = resposta();
		await controller.index({ query: { ...PERIODO, setor: '9' }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
	});

	test('acima do limite de linhas: 422 pedindo filtro menor', async () => {
		db.query.mockResolvedValueOnce([{ n: controller.LIMITE_LINHAS + 1 }]);
		const res = resposta();
		await controller.index({ query: PERIODO, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch('período menor');
	});

	test('insumos=1: os componentes de cada produto do lote, iguais para os responsáveis; sem pedir, não vêm', async () => {
		db.query
			.mockResolvedValueOnce([{ n: 2 }])
			.mockResolvedValueOnce([linhaBanco({ id: 1 }), linhaBanco({ id: 2, item: 2 })])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ lote: 10, item: 1, seq: 1, subproduto: 9, quantidade: '4.0000000', montada: '2.0000000' }])
			.mockResolvedValueOnce([{ codigo: 9, descricao: 'PARAFUSO', unidade: 'UN' }]);
		const res = resposta();
		await controller.index({ query: { ...PERIODO, insumos: '1' }, userId: 1 }, res);
		expect(res.corpo.data.map((l) => l.insumos)).toEqual([[{ subproduto: 9, descricao: 'PARAFUSO', unidade: 'UN', quantidade: 4, montada: 2 }], []]);

		db.query.mockResolvedValueOnce([{ n: 1 }]).mockResolvedValueOnce([linhaBanco()]).mockResolvedValueOnce([]);
		const sem = resposta();
		await controller.index({ query: PERIODO, userId: 1 }, sem);
		expect(sem.corpo.data[0]).not.toHaveProperty('insumos');
	});

	test('página com responsáveis do lote e só os grupos da página, totais do filtro todo', async () => {
		db.query
			.mockResolvedValueOnce([{ n: 3 }])
			.mockResolvedValueOnce([linhaBanco({ id: 1 }), linhaBanco({ id: 2, lote: 11, item: 1 }), linhaBanco({ id: 3, lote: 12 })])
			.mockResolvedValueOnce([{ lote: 10, nomes: 'ANA/BIA' }]);
		const res = resposta();
		await controller.index({ query: { ...PERIODO, limit: '1', offset: '0' }, userId: 1 }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(3);
		expect(res.corpo.data).toHaveLength(1);
		expect(res.corpo.data[0]).toMatchObject({ lote: 10, responsaveis: 'ANA/BIA', grupo_chave: 'l10', comissao: 25 });
		expect(res.corpo.grupos.map((g) => g.chave)).toEqual(['l10']);
		expect(res.corpo.totais).toMatchObject({ registros: 3, comissao: 75 });
		const sql = db.query.mock.calls[1][0];
		expect(sql).toContain('ORDER BY b.LOTE, c.PRODUTO, c.ITEM');
		expect(sql).toContain('dp_publico.prod_comis_montagem');
	});
});
