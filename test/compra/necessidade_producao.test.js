/*
 * Testes da Necessidade de compra para produção (services/compras/necessidade_producao.js e
 * controllers/compra/necessidade_producao.js), sem banco: explosão nível a nível somando os pais, perda, estoque real
 * abatido uma vez, ciclos, matéria-prima direta, unidade de compra, filtros, módulo PPCP, permissões 060.01, 029.02 e
 * 009.11 e a cotação na unidade de compra.
 * Rodar: npx jest test/compra/necessidade_producao
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S' }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => true) }));
jest.mock('../../utils/chamar_handler', () => ({ chamar: jest.fn(async () => ({ status: 201, dados: { codigo: 77 } })) }));
jest.mock('../../controllers/compra/planilha_estoque', () => ({
	setoresLiberados: jest.fn(), casasDecimais: jest.fn(async () => ({ quantidade: 3, unitario: 2 })),
}));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({
	estoqueReal: { lerFormula: jest.fn(async () => ({ componentes: [] })), calcularPosicao: jest.fn() },
}));
jest.mock('../../controllers/compra/cotacao_compra', () => ({ criar: jest.fn() }));
jest.mock('../../services/compras/fornecedores_sugeridos', () => ({ sugerir: jest.fn(async () => [{ codigo: 8, nome: 'Fornecedor Teste' }]) }));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const modulos = require('../../utils/modulos_cliente');
const { chamar } = require('../../utils/chamar_handler');
const planilha = require('../../controllers/compra/planilha_estoque');
const movimentacao = require('../../controllers/compra/movimentacao_estoque');
const servico = require('../../services/compras/necessidade_producao');
const controller = require('../../controllers/compra/necessidade_producao');

const comp = (linhas) => new Map(Object.entries(linhas).map(([p, filhos]) => [Number(p), filhos.map(([subproduto, quantidade, perda = 0]) => ({ subproduto, quantidade, perda }))]));
const porCodigo = (itens) => Object.fromEntries(itens.map((i) => [i.produto, i]));
const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};

/*
 * Engenharia fictícia:
 *   1 Mesa   = 1 Tampo (2) + 4 Pé (3) + 8 Parafuso (10)
 *   2 Tampo  = 1,5 Chapa (4) + 0,5 Cola (5) com perda 0,1
 *   3 Pé     = 1 Tubo (6) + 2 Parafuso (10)
 *   7 Banco  = 3 Pé (3)
 */
const ENGENHARIA = {
	1: [[2, 1], [3, 4], [10, 8]],
	2: [[4, 1.5], [5, 0.5, 0.1]],
	3: [[6, 1], [10, 2]],
	7: [[3, 3]],
};

describe('explosão da engenharia', () => {
	test('soma o componente de todos os pais, multiplica pelo que o pai produz e inclui a perda', () => {
		const r = servico.explodir({ entradas: [{ produto: 1, quantidade: 10 }, { produto: 7, quantidade: 2 }], composicao: comp(ENGENHARIA) });
		const i = porCodigo(r.itens);
		expect(i[2]).toMatchObject({ tipo: 'subproduto', nivel: 1, necessario: 10, quantidade: 10 });
		expect(i[3]).toMatchObject({ tipo: 'subproduto', nivel: 1, necessario: 46 }); // 10×4 + 2×3
		expect(i[4]).toMatchObject({ tipo: 'materia_prima', nivel: 2, quantidade: 15 });
		expect(i[5].quantidade).toBeCloseTo(6); // 10 × (0,5 + 0,1)
		expect(i[6].quantidade).toBe(46);
		expect(i[10]).toMatchObject({ tipo: 'materia_prima', nivel: 2, quantidade: 172 }); // 10×8 direto + 46×2 dos pés
		expect(i[10].origens).toEqual([{ produto: 1, quantidade: 80 }, { produto: 3, quantidade: 92 }]);
		expect(r.produtos).toEqual([{ produto: 1, quantidade: 10, composto: true }, { produto: 7, quantidade: 2, composto: true }]);
		expect(r.ciclos).toEqual([]);
	});

	test('estoque real positivo abate cada componente uma vez, antes de explodir; o negativo não soma necessidade', () => {
		const estoque = new Map([[3, 6], [10, 50], [6, -5], [1, 999]]);
		const r = servico.explodir({ entradas: [{ produto: 1, quantidade: 10 }], composicao: comp(ENGENHARIA), estoque, descontar: true });
		const i = porCodigo(r.itens);
		expect(i[3]).toMatchObject({ necessario: 40, estoque: 6, usado: 6, quantidade: 34 });
		expect(i[6]).toMatchObject({ necessario: 34, estoque: -5, usado: 0, quantidade: 34 });
		expect(i[10]).toMatchObject({ necessario: 148, usado: 50, quantidade: 98 }); // 80 + 34×2 − 50
		expect(i[1]).toBeUndefined(); // o produto pedido é produzido inteiro (o estoque dele não abate)
	});

	test('sem descontar, o estoque não aparece nem abate', () => {
		const r = servico.explodir({ entradas: [{ produto: 3, quantidade: 1 }], composicao: comp(ENGENHARIA), estoque: new Map([[6, 10]]), descontar: false });
		expect(porCodigo(r.itens)[6]).toMatchObject({ estoque: null, usado: 0, quantidade: 1 });
	});

	test('subproduto coberto pelo estoque não explode para os componentes', () => {
		const r = servico.explodir({ entradas: [{ produto: 7, quantidade: 1 }], composicao: comp(ENGENHARIA), estoque: new Map([[3, 3]]), descontar: true });
		expect(r.itens.map((i) => i.produto)).toEqual([3]);
		expect(r.itens[0].quantidade).toBe(0);
	});

	test('produto da lista que também é componente de outro soma o pedido ao que os pais pedem', () => {
		const r = servico.explodir({ entradas: [{ produto: 7, quantidade: 1 }, { produto: 3, quantidade: 2 }], composicao: comp(ENGENHARIA) });
		expect(porCodigo(r.itens)[6].quantidade).toBe(5); // (3 + 2) tubos
	});

	test('ciclo na engenharia é ignorado e informado', () => {
		const ciclo = comp({ 1: [[2, 1]], 2: [[3, 2]], 3: [[1, 1], [9, 4]] });
		const r = servico.explodir({ entradas: [{ produto: 1, quantidade: 1 }], composicao: ciclo });
		expect(r.ciclos).toEqual([{ produto: 3, subproduto: 1 }]);
		expect(porCodigo(r.itens)[9].quantidade).toBe(8);
	});

	test('produto sem engenharia não gera itens', () => {
		const r = servico.explodir({ entradas: [{ produto: 99, quantidade: 5 }], composicao: new Map([[99, []]]) });
		expect(r.itens).toEqual([]);
		expect(r.produtos[0].composto).toBe(false);
	});

	test('nível é a maior distância até um produto da lista', () => {
		const { nivel } = servico.ordenarPorNivel([1], (p) => ({ 1: [2, 3], 2: [3], 3: [] }[p]));
		expect(nivel.get(3)).toBe(2);
	});

	test('carregarComposicao lê nível a nível e para no limite', async () => {
		db.query.mockReset();
		db.query.mockImplementation(async (sql, { replacements }) => replacements.lote.flatMap((p) => (ENGENHARIA[p] || []).map(([s, q]) => ({ produto: p, subproduto: s, quantidade: q, perda: 0 }))));
		const { composicao, excedeu } = await servico.carregarComposicao([1]);
		expect([...composicao.keys()].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 10]);
		expect(excedeu).toBe(false);
		expect(db.query).toHaveBeenCalledTimes(3);
		expect(db.query.mock.calls[0][0]).toContain('FROM dp_publico.com_prod');
	});
});

describe('unidade de compra', () => {
	test('converte da base pelo fator e arredonda para cima', () => {
		expect(servico.paraUnidadeDeCompra(172, 100)).toBe(1.72);
		expect(servico.paraUnidadeDeCompra(10, 3)).toBe(3.334);
		expect(servico.paraUnidadeDeCompra(6, 0)).toBe(6);
		expect(servico.paraUnidadeDeCompra(0.30000000000000004, 1)).toBe(0.3);
	});
});

describe('filtros', () => {
	test('lê codigo:quantidade, soma repetidos e aceita vírgula decimal só pelo ponto da lista', () => {
		const f = controller.lerFiltros({ setor: '3', produtos: '1:10, 7:2.5,1:5', descontar: 'n' });
		expect(f).toMatchObject({ setor: 3, descontar: false, erros: [] });
		expect(f.produtos).toEqual([{ produto: 1, quantidade: 15 }, { produto: 7, quantidade: 2.5 }]);
	});
	test('quantidade zero, produto inválido e lista longa viram erros', () => {
		expect(controller.lerProdutos('1:0,x:2').erros).toHaveLength(2);
		const muitos = Array.from({ length: 101 }, (_, n) => `${n + 1}:1`).join(',');
		expect(controller.lerProdutos(muitos).erros[0]).toContain('100');
		expect(controller.lerFiltros({}).descontar).toBe(true);
	});
});

describe('rotas', () => {
	const SETORES = [{ codigo: 3, nome: 'Fábrica', filial: 2, empresa: 'Indústria', compoe_atual: true, ativo: true }, { codigo: 4, nome: 'Antigo', filial: 2, empresa: 'Indústria', compoe_atual: false, ativo: false }];
	const CADASTRO = {
		1: ['Mesa', 'UN'], 2: ['Tampo', 'UN'], 3: ['Pé', 'UN'], 4: ['Chapa MDF', 'M2'], 5: ['Cola', 'KG'], 6: ['Tubo', 'M'], 10: ['Parafuso', 'UN', 'CX', 100], 7: ['Banco', 'UN'],
	};

	beforeEach(() => {
		jest.clearAllMocks();
		helper.verificarPermissao.mockResolvedValue(true);
		modulos.ativo.mockResolvedValue(true);
		planilha.setoresLiberados.mockResolvedValue(SETORES);
		movimentacao.estoqueReal.calcularPosicao.mockResolvedValue(new Map([[10, { produto: 10, estoque_real: 72 }]]));
		jest.spyOn(servico, 'carregarComposicao').mockImplementation(async () => ({ composicao: comp(ENGENHARIA), excedeu: false }));
		jest.spyOn(servico, 'cadastro').mockImplementation(async (codigos) => new Map(codigos.filter((c) => CADASTRO[c]).map((c) => {
			const [descricao, unidade, sigla, fator] = CADASTRO[c];
			return [c, { descricao, identificacao_1: '', ativo: c !== 6, ult_custo: 2, custo_medio: 1.5, unidade, compra: { sigla: sigla || unidade, fator: fator || 1 } }];
		})));
		db.query.mockResolvedValue([{ nome: 'Comprador Teste' }]);
	});

	test('sem o módulo PPCP: 403 sem calcular', async () => {
		modulos.ativo.mockResolvedValue(false);
		const res = resposta();
		await controller.index({ query: { setor: '3', produtos: '1:1' }, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.modulo).toBe('ppcp');
		expect(servico.carregarComposicao).not.toHaveBeenCalled();
	});

	test('sem a 060.01: 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '060.01');
		const res = resposta();
		await controller.index({ query: { setor: '3', produtos: '1:1' }, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('060.01');
	});

	test('sem produto ou setor: 422; setor não liberado: 403', async () => {
		let res = resposta();
		await controller.index({ query: {}, userId: 5 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(2);
		res = resposta();
		await controller.index({ query: { setor: '9', produtos: '1:1' }, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
	});

	test('cálculo com estoque do setor, listas ordenadas, unidade de compra, custos e avisos', async () => {
		const res = resposta();
		await controller.index({ query: { setor: '3', produtos: '1:10' }, userId: 5 }, res);
		expect(res.statusCode).toBe(200);
		const c = res.corpo;
		expect(movimentacao.estoqueReal.calcularPosicao.mock.calls[0][0]).toMatchObject({ setores: [3], produto: null });
		expect(c.subprodutos.map((i) => i.descricao)).toEqual(['Pé', 'Tampo']);
		expect(c.materias_primas.map((i) => i.descricao)).toEqual(['Chapa MDF', 'Cola', 'Parafuso', 'Tubo']);
		const parafuso = c.materias_primas.find((i) => i.produto === 10);
		expect(parafuso).toMatchObject({ necessario: 160, usado: 72, quantidade: 88, unidade: 'UN', compra: { sigla: 'CX', fator: 100, quantidade: 0.88 }, custo_total: 176 });
		expect(parafuso.origens.map((o) => o.descricao)).toEqual(['Mesa', 'Pé']);
		expect(c.totais).toMatchObject({ subprodutos: 2, materias_primas: 4, comprar: 4 });
		expect(c.contexto).toMatchObject({ descontar: true, ver_custos: true, setor: { codigo: 3 } });
		expect(c.avisos.some((a) => a.includes('inativas'))).toBe(true);
	});

	test('sem a 009.11 os custos não vão; sem descontar o estoque não é lido', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '009.11');
		const res = resposta();
		await controller.index({ query: { setor: '3', produtos: '7:1', descontar: 'N' }, userId: 5 }, res);
		expect(movimentacao.estoqueReal.calcularPosicao).not.toHaveBeenCalled();
		expect(res.corpo.materias_primas.every((i) => i.ult_custo === null && i.custo_total === null)).toBe(true);
		expect(res.corpo.totais.custo_total).toBeNull();
	});

	test('produto sem engenharia gera aviso', async () => {
		const res = resposta();
		await controller.index({ query: { setor: '3', produtos: '4:1' }, userId: 5 }, res);
		expect(res.corpo.avisos[0]).toContain('não tem engenharia');
	});

	test('opções: só setores ativos e as permissões', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '029.02');
		const res = resposta();
		await controller.opcoes({ query: {}, userId: 5 }, res);
		expect(res.corpo.setores.map((s) => s.codigo)).toEqual([3]);
		expect(res.corpo).toMatchObject({ ver_custos: true, pode_cotacao: false, limites: { produtos: 100 } });
	});

	test('cotação: exige a 029.02', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '029.02');
		const res = resposta();
		await controller.cotacao({ body: { setor: 3, itens: [{ produto: 10, quantidade: 88 }] }, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		expect(chamar).not.toHaveBeenCalled();
	});

	test('cotação: converte para a unidade de compra, usa a empresa do setor e grava a origem', async () => {
		const res = resposta();
		await controller.cotacao({ body: { setor: 3, prazo_resposta: '2026-12-20', observacoes: 'Lote da mesa', fornecedores: [8, { fornecedor: 9 }], itens: [{ produto: 10, quantidade: 88 }, { produto: 6, quantidade: '34,5' }, { produto: 10, quantidade: 1 }, { produto: 4, quantidade: 0 }] }, userId: 5 }, res);
		expect(res.statusCode).toBe(201);
		const novo = chamar.mock.calls[0][2];
		expect(novo).toMatchObject({ filial: 2, setor: 3, comprador: 5, prazo_resposta: '2026-12-20', fornecedores: [{ fornecedor: 8 }, { fornecedor: 9 }] });
		expect(novo.itens).toEqual([{ produto: 10, quantidade: 0.88 }, { produto: 6, quantidade: 34.5 }]);
		expect(novo.observacoes).toMatch(/^Lote da mesa\. Gerada pela Necessidade de compra para produção em .* por Comprador Teste$/);
	});

	test('cotação sem itens válidos ou com setor não liberado: 422', async () => {
		let res = resposta();
		await controller.cotacao({ body: { setor: 3, itens: [{ produto: 10, quantidade: 0 }] }, userId: 5 }, res);
		expect(res.statusCode).toBe(422);
		res = resposta();
		await controller.cotacao({ body: { setor: 9, itens: [{ produto: 10, quantidade: 1 }] }, userId: 5 }, res);
		expect(res.statusCode).toBe(422);
	});
});
