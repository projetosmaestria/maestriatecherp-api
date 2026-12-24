/*
 * Relatórios de Lotes de montagem (services/estoque/relatorios_lote_montagem.js) sem banco: componentes somados, ficha com
 * cliente, lotes/séries e estoque, relação agrupada com subtotais, limite de linhas, visibilidade do estoque por empresa,
 * permissão 063.05 e a recusa do "Criar Montagem" na finalização dos selecionados.
 * Rodar: npx jest test/estoque/relatorios_lote_montagem
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true) }));

const banco = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/estoque/relatorios_lote_montagem');
const controller = require('../../controllers/compra/lote_montagem');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const req = (extra = {}) => ({ userId: 7, params: {}, query: {}, body: {}, ...extra });
const linha = (extra = {}) => ({ lote: 1, item: 1, produto: 5, descricao: 'MESA', pedido: 0, cliente: 0, cliente_nome: '', setor_nome: 'DEPÓSITO', quantidade: 2, produzido: 1, ...extra });

/** Responde às consultas pelo primeiro trecho que casar; o que não casar devolve []. */
const consultas = (mapa) => banco.query.mockImplementation(async (sql) => {
	const s = sql.replace(/\s+/g, ' ');
	const achou = mapa.find(([re]) => re.test(s));
	return achou ? achou[1] : [];
});

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.permitidas.mockResolvedValue(null);
	filiais.condicao.mockResolvedValue('');
	consultas([]);
});

describe('componentes somados', () => {
	test('soma quantidade, montado e custo do mesmo componente, em ordem de código e sem erro de ponto flutuante', () => {
		expect(servico.somarComponentes([
			{ subproduto: 9, descricao: 'B', unidade: 'UN', quantidade: 0.1, montada: 0, custo_total: 1.1 },
			{ subproduto: 3, descricao: 'A', unidade: 'M', quantidade: 5, montada: 5, custo_total: 2 },
			{ subproduto: 9, descricao: 'B', unidade: 'UN', quantidade: 0.2, montada: 0.1, custo_total: 2.2 },
		])).toEqual([
			{ subproduto: 3, descricao: 'A', unidade: 'M', quantidade: 5, montada: 5, custo_total: 2 },
			{ subproduto: 9, descricao: 'B', unidade: 'UN', quantidade: 0.3, montada: 0.1, custo_total: 3.3 },
		]);
	});

	test('sem custo nas linhas (sem a 063.09), o somado também não tem', () => {
		expect(servico.somarComponentes([{ subproduto: 9, quantidade: 1 }])[0]).not.toHaveProperty('custo_total');
	});
});

describe('ficha', () => {
	const lote = () => ({ codigo: 10, produtos: [
		{ item: 1, pedido: 80, composicao: [{ seq: 1, subproduto: 9, descricao: 'B', unidade: 'UN', quantidade: 2, montada: 0 }] },
		{ item: 2, pedido: 0, composicao: [{ seq: 1, subproduto: 9, descricao: 'B', unidade: 'UN', quantidade: 3, montada: 1 }] },
	] });
	const MAPA = [
		[/cad_orca o LEFT JOIN/, [{ pedido: 80, cliente: 4, cliente_nome: 'CLIENTE X', cidade: 'MARINGÁ', estado: 'PR', emissao: '2026-12-01' }]],
		[/lotes_series_comp_lote x/, [{ lote_montagem: 10, item: 1, seq: 1, quantidade: '2.0000000', lote: 'A1', serie: '', validade: '2027-01-10' }]],
		[/prod_setor ps/, [{ produto: 9, estoque: '7.5' }]],
	];

	test('cliente só no item com pedido, separados no componente certo, somados e estoque atual', async () => {
		consultas(MAPA);
		const [l] = await servico.completarFicha(req(), [lote()], { estoque: true });
		expect(l.produtos[0]).toMatchObject({ cliente: 4, cliente_nome: 'CLIENTE X' });
		expect(l.produtos[1]).toMatchObject({ cliente: 0, cliente_nome: '' });
		expect(l.produtos[0].composicao[0]).toMatchObject({ estoque: 7.5, separados: [{ lote: 'A1', serie: '', validade: '2027-01-10', quantidade: 2 }] });
		expect(l.produtos[1].composicao[0].separados).toEqual([]);
		expect(l.componentes).toEqual([{ subproduto: 9, descricao: 'B', unidade: 'UN', quantidade: 5, montada: 1, estoque: 7.5 }]);
	});

	test('sem pedir o estoque, não consulta nem devolve', async () => {
		consultas(MAPA);
		const [l] = await servico.completarFicha(req(), [lote()]);
		expect(l.componentes[0]).not.toHaveProperty('estoque');
		expect(banco.query.mock.calls.some(([s]) => /prod_setor/.test(s))).toBe(false);
	});

	test('estoque só dos setores do estoque atual das empresas liberadas; produto sem saldo vale 0', async () => {
		filiais.condicao.mockResolvedValue(' AND st.FILIAL IN (2)');
		const saldos = await servico.estoqueAtual(req(), [9, 9, 0]);
		expect([...saldos]).toEqual([[9, 0]]);
		expect(banco.query.mock.calls[0][0]).toMatch(/EST_ATUAL = 'X'[\s\S]*st\.FILIAL IN \(2\)/);
	});
});

describe('relação de lotes', () => {
	const linhas = [
		linha({ lote: 2, pedido: 81, cliente: 5, cliente_nome: 'Zeca' }), linha({ lote: 1, item: 2, produto: 6, descricao: 'ARMÁRIO', quantidade: 0.1, produzido: 0 }),
		linha({ lote: 1, item: 1, pedido: 80, cliente: 4, cliente_nome: 'Ana', quantidade: 0.2, produzido: 0 }),
	];

	test('por lote: ordem do lote e do item, subtotais e total geral', () => {
		const r = servico.agrupar(linhas, 'lote');
		expect(r.data.map((l) => `${l.lote}/${l.item}`)).toEqual(['1/1', '1/2', '2/1']);
		expect(r.grupos).toMatchObject([{ chave: 'l1', registros: 2, lotes: 1, quantidade: 0.3 }, { chave: 'l2', registros: 1, quantidade: 2, produzido: 1 }]);
		expect(r.totais).toEqual({ registros: 3, lotes: 2, quantidade: 2.3, produzido: 1 });
	});

	test('por cliente e por pedido: em ordem, com os sem pedido por último', () => {
		expect(servico.agrupar(linhas, 'cliente').grupos.map((g) => g.chave)).toEqual(['c4', 'c5', 'c0']);
		expect(servico.agrupar(linhas, 'pedido').grupos.map((g) => g.chave)).toEqual(['o80', 'o81', 'o0']);
	});

	test('por produto: ordem alfabética', () => {
		expect(servico.agrupar(linhas, 'produto').grupos.map((g) => g.chave)).toEqual(['p6', 'p5']);
	});

	test('sem a 063.05: 403 sem consultar', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.relacao(req(), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/063\.05/);
		expect(banco.query).not.toHaveBeenCalled();
	});

	test('usa os filtros e a visibilidade da listagem; com produto, só as linhas dele', async () => {
		filiais.permitidas.mockResolvedValue([3]);
		consultas([[/COUNT\(\*\) n FROM/, [{ n: 0 }]]]);
		const res = resposta();
		await controller.relacao(req({ query: { produto: '5', situacao: 'F', agrupar: 'invalido' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ total: 0, agrupar: 'lote', data: [], grupos: [] });
		expect(res.corpo).not.toHaveProperty('componentes');
		const [sql, opcoes] = banco.query.mock.calls.find(([s]) => /COUNT\(\*\) n FROM `teste_principal`\.cad_lote/.test(s));
		expect(sql).toMatch(/s\.FILIAL IN \(3\)/);
		expect(sql).toMatch(/pl\.PRODUTO = :produto_linha/);
		expect(opcoes.replacements).toMatchObject({ produto: 5, produto_linha: 5, situacoes: ['F'] });
	});

	test('acima do limite: 422 pedindo um filtro menor, sem ler as linhas', async () => {
		consultas([[/COUNT\(\*\) n FROM/, [{ n: servico.LIMITE_LINHAS + 1 }]]]);
		const res = resposta();
		await controller.relacao(req(), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/20\.001 produtos/);
	});

	test('componentes somados só dos produtos do filtro', async () => {
		consultas([
			[/COUNT\(\*\) n FROM/, [{ n: 1 }]],
			[/JOIN `teste_principal`\.pro_lote pl/, [{ lote: 1, item: 1, produto: 5, quantidade: 1, produzido: 0, pedido: 0, situacao: 'A' }]],
			[/comp_lote c WHERE/, [{ lote: 1, item: 1, seq: 1, subproduto: 9, quantidade: 2, montada: 0 }, { lote: 1, item: 2, seq: 1, subproduto: 9, quantidade: 50, montada: 0 }]],
		]);
		const res = resposta();
		await controller.relacao(req({ query: { produto: '5', composicao: '1' } }), res);
		expect(res.corpo.componentes).toMatchObject([{ subproduto: 9, quantidade: 2, estoque: 0 }]);
	});
});

describe('finalizar selecionados', () => {
	test('lote de "Criar Montagem" por fazer: 422, sem abrir transação nem registrar', async () => {
		consultas([[/cad_lote l LEFT JOIN/, [{ codigo: 25, situacao: 'A', origem: 1 }]], [/CRIAR_MONTAGEM = 'S' AND PRODUZIDO < QTDE/, [{ n: 1 }]]]);
		const res = resposta();
		await controller.efetivar(req({ params: { id: 25 }, body: { em_lote: true } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/Criar Montagem/);
		expect(banco.transaction).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});
