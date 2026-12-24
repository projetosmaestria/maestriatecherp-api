/*
 * Nota de saída manual: composição padrão dos produtos (comp_nf), sem banco. Primeiro nível da estrutura (com_prod) × a
 * quantidade do item na unidade base, numa inserção só; complementar, nota de débito e SAX PDV não gravam.
 * Rodar: npx jest test/vendas/nota_saida_composicao
 */
const mockBanco = { estrutura: [], sql: [] };
jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'teste_principal', PUB: () => 'teste_publico',
	consultar: jest.fn(async (sql, r, t) => { mockBanco.sql.push({ sql, r, t }); return mockBanco.estrutura; }),
	executar: jest.fn(async (sql, r, t) => { mockBanco.sql.push({ sql, r, t }); }),
}));
jest.mock('../../databases/sq_principal', () => ({}));
jest.mock('../../services/estoque/unidades', () => ({ doProdutos: jest.fn(async (db, ids) => new Map(ids.map((p) => [p, [{ sigla: 'UN', fator_qtde: 1 }, { sigla: 'CX', fator_qtde: 12 }]]))) }));
const banco = require('../../services/financeiro/baixa/banco');
const { gravarComposicao, linhasDaComposicao, doProduto, daNota } = require('../../services/vendas/nota_saida/composicao');

const estrutura = [
	{ PRODUTO: 144, SEQ: 1, SUBPRODUTO: 143, QUANTIDADE: '1.0000000' },
	{ PRODUTO: 144, SEQ: 2, SUBPRODUTO: 121, QUANTIDADE: '0.1000000' },
	{ PRODUTO: 144, SEQ: 3, SUBPRODUTO: 0, QUANTIDADE: '1.0000000' },
];
const item = (produto, quantidade, fatorQtde = 1) => ({ produto, quantidade, unid: { fatorQtde } });

beforeEach(() => { mockBanco.estrutura = estrutura; mockBanco.sql = []; });

test('quantidade na unidade base, em 6 casas; o número do item conta os itens sem estrutura', () => {
	expect(linhasDaComposicao([item(9, 1), item(144, 3, 12), item(144, 0.333333)], estrutura)).toEqual([
		{ item: 2, seq: 1, subproduto: 143, quantidade: 36 }, { item: 2, seq: 2, subproduto: 121, quantidade: 3.6 },
		{ item: 3, seq: 1, subproduto: 143, quantidade: 0.333333 }, { item: 3, seq: 2, subproduto: 121, quantidade: 0.033333 },
	]);
	expect(linhasDaComposicao([item(144, 0)], estrutura)).toEqual([]);
});

test('grava tudo numa inserção, na transação da nota', async () => {
	const t = { id: 'tx' };
	expect(await gravarComposicao(t, { c: { produtos: [item(144, 2)] }, nota: 77 })).toBe(2);
	const insercoes = mockBanco.sql.filter((x) => /INSERT INTO teste_principal\.comp_nf/.test(x.sql));
	expect(insercoes).toHaveLength(1);
	expect(insercoes[0].r.linhas).toEqual([[77, 1, 1, 143, 2], [77, 1, 2, 121, 0.2]]);
	expect(mockBanco.sql.every((x) => x.t === t)).toBe(true);
});

test('sem estrutura não insere; complementar, nota de débito, MaestriaTech PDV e nota só de serviços nem consultam', async () => {
	mockBanco.estrutura = [];
	expect(await gravarComposicao({}, { c: { produtos: [item(9, 1)] }, nota: 77 })).toBe(0);
	expect(mockBanco.sql).toHaveLength(1);
	mockBanco.sql = [];
	const produtos = [item(144, 1)];
	for (const c of [{ produtos, complementar: true }, { produtos, notaDebito: true }, { produtos, perfil: {} }, { produtos: [] }]) {
		expect(await gravarComposicao({}, { c, nota: 77 })).toBe(0);
	}
	expect(mockBanco.sql).toHaveLength(0);
});

describe('consulta (só mostra)', () => {
	const nomes = [{ CODIGO: 143, DESCRICAO: 'Folha do portão', UNIDADE: 'UN' }];
	const responder = (composicao) => banco.consultar.mockImplementation(async (sql) => (/cad_prod/.test(sql) ? nomes : /comp_nf/.test(sql) ? composicao : mockBanco.estrutura));

	test('antes de gravar: o mesmo cálculo da gravação, na unidade escolhida; sigla desconhecida vale a padrão', async () => {
		responder([]);
		expect(await doProduto(144, { quantidade: 2, unidade: 'cx' })).toEqual([
			{ item: 1, seq: 1, subproduto: 143, quantidade: 24, descricao: 'Folha do portão', unidade: 'UN' },
			{ item: 1, seq: 2, subproduto: 121, quantidade: 2.4, descricao: '', unidade: '' },
		]);
		expect((await doProduto(144, { quantidade: 2, unidade: 'XX' }))[0].quantidade).toBe(2);
	});

	test('nota gravada: componentes por item; sem composição, mapa vazio', async () => {
		responder([{ SEQUENCIA: 2, SEQ: 1, SUBPRODUTO: 143, QUANTIDADE: '4.0000000' }]);
		const m = await daNota(77);
		expect([...m.keys()]).toEqual([2]);
		expect(m.get(2)[0]).toMatchObject({ subproduto: 143, quantidade: 4, descricao: 'Folha do portão' });
		responder([]);
		expect((await daNota(77)).size).toBe(0);
	});
});
