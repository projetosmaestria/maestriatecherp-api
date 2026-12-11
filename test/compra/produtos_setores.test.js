/*
 * Testes do relatório Produtos nos setores (services/estoque/produtos_setores.js e controllers/compra/produtos_setores.js),
 * sem banco: filtros do desktop no WHERE, valores pela unidade base, subtotais, lotes/séries da página, permissão 051.02,
 * setores não liberados e custos só com 009.11.
 * Rodar: npx jest test/compra/produtos_setores
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S' }));
jest.mock('../../controllers/compra/planilha_estoque_filtros', () => ({
	listas: jest.fn(async () => ({ grupo: [{ valor: 1, texto: 'Fixadores' }], subgrupo: [], marca: [] })), rotulos: jest.fn(async () => ({ marca: 'Marca' })),
}));
jest.mock('../../controllers/compra/planilha_estoque', () => ({
	setoresLiberados: jest.fn(), tabelasDoUsuario: jest.fn(), casasDecimais: jest.fn(async () => ({ quantidade: 3, unitario: 2 })),
}));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const planilha = require('../../controllers/compra/planilha_estoque');
const servico = require('../../services/estoque/produtos_setores');
const controller = require('../../controllers/compra/produtos_setores');

const filtros = (extra = {}) => ({ ...controller.lerFiltros({}), ...extra });
const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	planilha.setoresLiberados.mockResolvedValue([
		{ codigo: 1, nome: 'Loja', filial: 1, empresa: 'Matriz' },
		{ codigo: 2, nome: 'Depósito', filial: 1, empresa: 'Matriz' },
	]);
	planilha.tabelasDoUsuario.mockResolvedValue({ padrao: 3, tabelas: [{ codigo: 3, descricao: 'Varejo' }, { codigo: 4, descricao: 'Atacado' }] });
});

describe('leitura dos filtros', () => {
	test('padrões do desktop: todas as situações de estoque e só produtos ativos', () => {
		const f = controller.lerFiltros({});
		expect(f.estoque).toBe('todas');
		expect(f.cadastro).toBe('ativos');
		expect(f.lotes).toBe(false);
	});

	test('valores inválidos voltam ao padrão e listas são limpas', () => {
		const f = controller.lerFiltros({ estoque: 'xpto', cadastro: 'algum', setores: '2,a,2,-1,5', subgrupo: '1:2,x,3:4', lotes: 's', produto: '12a' });
		expect(f.estoque).toBe('todas');
		expect(f.cadastro).toBe('ativos');
		expect(f.setores).toEqual([2, 5]);
		expect(f.subgrupo).toEqual(['1:2', '3:4']);
		expect(f.lotes).toBe(true);
		expect(f.produto).toBe(0);
	});

	test('paginação: limite de 500 e -1 para exportar tudo', () => {
		expect(controller.lerPaginacao({})).toEqual({ limit: 50, offset: 0 });
		expect(controller.lerPaginacao({ limit: '9999', offset: '100' })).toEqual({ limit: 500, offset: 100 });
		expect(controller.lerPaginacao({ limit: '-1', offset: '100' })).toEqual({ limit: -1, offset: 0 });
	});
});

describe('condições da consulta', () => {
	test('cada filtro do desktop vira uma condição com parâmetro', () => {
		const { where, params } = servico.montarCondicoes(filtros({
			produto: 7, marca: [3], grupo: [1], subgrupo: ['1:2'], fornecedor: [9], estoque: 'negativo', cadastro: 'inativos',
		}), [1, 2]);
		expect(where).toContain('PS.SETOR IN (:setores)');
		expect(where).toContain('PS.PRODUTO = :produto');
		expect(where).toContain('CP.MARCA IN (:marca)');
		expect(where).toContain('CP.GRUPO IN (:grupo)');
		expect(where).toContain('(CP.GRUPO = :sg_g0 AND CP.SUBGRUPO = :sg_s0)');
		expect(where).toContain('CP.ULT_FORNECEDOR IN (:fornecedor)');
		expect(where).toContain('ROUND(PS.ESTOQUE, 7) < 0');
		expect(where).toContain("COALESCE(CP.ATIVO, '') <> 'S'");
		expect(params).toMatchObject({ setores: [1, 2], produto: 7, marca: [3], sg_g0: 1, sg_s0: 2, fornecedor: [9] });
	});

	test('"todos" e "todas" não filtram; texto escapa curingas e aceita o código', () => {
		const { where, params } = servico.montarCondicoes(filtros({ cadastro: 'todos', texto: '15' }), [1]);
		expect(where).not.toContain('CP.ATIVO');
		expect(where).not.toContain('ROUND(PS.ESTOQUE');
		expect(where).toContain('PS.PRODUTO = :textoCodigo');
		expect(params.textoCodigo).toBe(15);
		expect(servico.montarCondicoes(filtros({ texto: '50%_a' }), [1]).params.texto).toBe('%50\\%\\_a%');
	});
});

describe('valores e totais', () => {
	test('custo e preço na unidade do saldo; totais pela unidade base', () => {
		const l = servico.montarLinha({ id: 1, setor: 1, produto: 2, unidade: 'CX', fator: 12, estoque: 2, saldo_base: 24, custo_medio: 1.5, ult_custo: 2, preco: 3 }, true);
		expect(l.custo_medio).toBe(18);
		expect(l.custo_medio_total).toBe(36);
		expect(l.ult_custo_total).toBe(48);
		expect(l.preco).toBe(36);
		expect(l.preco_total).toBe(72);
		expect(servico.montarLinha({ id: 1, unidade: 'UND', estoque: 1, custo_medio: 9 }, false)).not.toHaveProperty('custo_medio');
	});

	test('total geral soma os subtotais', () => {
		const t = servico.somar([{ registros: 2, estoque: 1.5, custo_medio_total: 10.005 }, { registros: 3, estoque: -0.5, custo_medio_total: 1 }], true);
		expect(t).toEqual({ registros: 5, estoque: 1, custo_medio_total: 11.01, ult_custo_total: 0, preco_total: 0 });
		expect(servico.somar([])).toEqual({ registros: 0, estoque: 0 });
	});
});

describe('lotes e séries', () => {
	test('uma consulta para a página; série quando preenchida, senão o lote', async () => {
		db.query.mockResolvedValueOnce([
			{ produto: 5, setor: 1, lote: 'L1', serie: '', estoque: 2, unidade: 'UN' },
			{ produto: 5, setor: 1, lote: '', serie: 'S9', estoque: 1, unidade: 'UN' },
			{ produto: 5, setor: 2, lote: 'L2', serie: '', estoque: 4, unidade: 'UN' },
		]);
		const linhas = await servico.anexarLotes([
			{ produto: 5, setor: 1, lote_serie: true }, { produto: 5, setor: 2, lote_serie: true }, { produto: 6, setor: 1, lote_serie: false },
		], 'positivo');
		expect(db.query).toHaveBeenCalledTimes(1);
		expect(db.query.mock.calls[0][0]).toContain('ROUND(B.ESTOQUE, 7) > 0');
		expect(linhas[0].lotes.map((x) => x.lote_serie)).toEqual(['L1', 'S9']);
		expect(linhas[1].lotes).toHaveLength(1);
		expect(linhas[2].lotes).toEqual([]);
	});

	test('sem produto com controle de lote não consulta o banco', async () => {
		const linhas = await servico.anexarLotes([{ produto: 1, setor: 1, lote_serie: false }], 'todas');
		expect(db.query).not.toHaveBeenCalled();
		expect(linhas[0].lotes).toEqual([]);
	});
});

describe('rotas', () => {
	test('sem 051.02: 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.index({ query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('051.02');
		expect(db.query).not.toHaveBeenCalled();
	});

	test('setor fora dos liberados: 403 sem consultar', async () => {
		const res = resposta();
		await controller.index({ query: { setores: '1,99' }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(db.query).not.toHaveBeenCalled();
	});

	test('lista com subtotais; sem 009.11 não traz custos nem consulta preço', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '009.11');
		db.query
			.mockResolvedValueOnce([{ id: 1, setor: 1, setor_nome: 'Loja', produto: 5, descricao: 'Parafuso', unidade: 'UN', estoque: 3 }])
			.mockResolvedValueOnce([{ setor: 1, setor_nome: 'Loja', filial: 1, registros: 1, estoque: 3 }]);
		const res = resposta();
		await controller.index({ query: { tabela: '4' }, userId: 1 }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(1);
		expect(res.corpo.subtotais[0]).toMatchObject({ setor: 1, registros: 1, estoque: 3, empresa: 'Matriz' });
		expect(res.corpo.data[0]).not.toHaveProperty('custo_medio');
		expect(res.corpo.contexto).toMatchObject({ ver_custos: false, tabela: 0 });
		expect(db.query.mock.calls[0][0]).not.toContain('prod_tabprecos');
		expect(db.query.mock.calls[0][1].replacements.setores).toEqual([1, 2]);
	});

	test('com 009.11: tabela não liberada cai na padrão do usuário', async () => {
		db.query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
		const res = resposta();
		await controller.index({ query: { tabela: '8' }, userId: 1 }, res);
		expect(res.corpo.contexto).toMatchObject({ ver_custos: true, tabela: 3 });
		expect(db.query.mock.calls[0][1].replacements.tabela).toBe(3);
		expect(res.corpo.totais).toEqual({ registros: 0, estoque: 0, custo_medio_total: 0, ult_custo_total: 0, preco_total: 0 });
	});

	test('opções sem 009.11 não listam tabelas de preço', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '009.11');
		db.query.mockResolvedValueOnce([{ codigo: 1, nome: 'Matriz' }]);
		const res = resposta();
		await controller.opcoes({ query: {}, userId: 1 }, res);
		expect(res.corpo.tabelas).toEqual([]);
		expect(res.corpo.setores).toHaveLength(2);
		expect(res.corpo.padroes).toEqual({ estoque: 'todas', cadastro: 'ativos' });
		expect(res.corpo.grupos).toEqual([{ valor: 1, texto: 'Fixadores' }]);
		expect(res.corpo.rotulos.marca).toBe('Marca');
	});
});
