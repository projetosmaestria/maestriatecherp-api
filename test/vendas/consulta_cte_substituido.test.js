/*
 * Títulos em aberto do CT-e substituído (services/vendas/consulta_cte/substituido.js), sem banco: leitura do CT-e, parcelas,
 * boletos e exclusão simulados.
 * Rodar: npx jest test/vendas/consulta_cte_substituido
 */
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}` }));
const mockDb = {};
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	emTransacao: jest.fn(async (t, fn) => fn({})),
	consultar: jest.fn(async () => (mockDb.anexo ? [mockDb.anexo] : [])),
	executar: jest.fn(async () => 1),
}));
jest.mock('../../services/vendas/nota_saida_nucleo/colunas', () => ({ atualizar: jest.fn() }));
jest.mock('../../services/vendas/consulta_cte/consulta', () => ({
	lerCte: jest.fn(async (id) => { if (!mockDb.original || mockDb.original.id !== id) throw Object.assign(new Error('não encontrado'), { status: 404 }); return mockDb.original; }),
	lerParcelas: jest.fn(async () => mockDb.parcelas),
}));
jest.mock('../../services/financeiro/baixa/titulo', () => ({ excluirReceberGerado: jest.fn(async () => 1) }));
jest.mock('../../services/financeiro/cobranca_bancaria/exclusao', () => ({ registrados: jest.fn(async (c) => c.filter((x) => mockDb.boletos.includes(x)).map((codigo) => ({ codigo }))) }));

const s = require('../../services/vendas/consulta_cte/substituido');
const titulo = require('../../services/financeiro/baixa/titulo');
const banco = require('../../services/fiscal/sysnf/banco');

const CHAVE = '41261207266363000112570010000000151000003210';
const substituto = (extra = {}) => ({ id: 900, tipo: '3', situacao: 'A', cancelada: false, numero: 20, serie: '1', ambiente_nome: 'Produção', ...extra });
const parcela = (codigo, extra = {}) => ({ id: codigo * 10, parcela: 1, valor: 100, vencimento: '2027-01-10', titulo: codigo, titulo_existe: true, baixado: false, ...extra });

beforeEach(() => {
	jest.clearAllMocks();
	Object.assign(mockDb, {
		anexo: { codigo: 321, chave: CHAVE }, original: { id: 321, numero: 15, serie: '1', chave: CHAVE, ambiente_nome: 'Produção' },
		parcelas: [parcela(1), parcela(2, { baixado: true }), parcela(3), parcela(4)], boletos: [3],
	});
});

test('prévia: separa os que podem sair dos recebidos e dos com boleto', async () => {
	const p = await s.previa(substituto(), {});
	expect(p).toMatchObject({ pode: true, impedimentos: [], original: { id: 321, numero: 15 } });
	expect(p.titulos.map((x) => x.codigo)).toEqual([1, 4]);
	expect(p.titulos_mantidos.map((x) => x.codigo)).toEqual([2, 3]);
	expect(await s.pendentes(substituto(), {})).toBe(2);
});

test('exclui só os confirmados e solta a parcela', async () => {
	const r = await s.cancelarTitulos(substituto(), [1, '1'], {});
	expect(r).toMatchObject({ titulos_excluidos: [1], titulos_mantidos: [], original: { id: 321 } });
	expect(titulo.excluirReceberGerado).toHaveBeenCalledTimes(1);
	expect(banco.executar).toHaveBeenCalledWith(expect.stringMatching(/LIG_CODIGO_CT_RECEB = 0/), { p: 10 }, expect.anything());
});

test('recebido ou com boleto nunca é excluído, mesmo se for pedido', async () => {
	const r = await s.cancelarTitulos(substituto(), [2, 3], {});
	expect(r.titulos_excluidos).toEqual([]);
	expect(r.titulos_mantidos.map((x) => x.codigo)).toEqual([2, 3]);
	expect(titulo.excluirReceberGerado).not.toHaveBeenCalled();
});

test.each([
	['substituto não autorizado', { situacao: 'N' }, {}, /ainda não está autorizado/],
	['substituto cancelado', { cancelada: true }, {}, /ainda não está autorizado/],
	['homologação com original de produção', { ambiente_nome: 'Homologação' }, {}, /sem valor fiscal/],
	['chave do original diferente', {}, { anexo: { codigo: 321, chave: CHAVE.replace(/0$/, '9') } }, /A chave do CT-e substituído/],
	['original de empresa não liberada ou fora do MaestriaTech', {}, { original: null }, /não está no SAX/],
])('%s: impede e nada é excluído', async (nome, extra, db, motivo) => {
	Object.assign(mockDb, db);
	expect((await s.previa(substituto(extra), {})).pode).toBe(false);
	await expect(s.cancelarTitulos(substituto(extra), [1], {})).rejects.toMatchObject({ status: 422, message: expect.stringMatching(motivo) });
	expect(titulo.excluirReceberGerado).not.toHaveBeenCalled();
	expect(await s.pendentes(substituto(extra), {})).toBe(0);
});

test('título que não é do original: 409; lista vazia e CT-e normal: 422', async () => {
	await expect(s.cancelarTitulos(substituto(), [1, 99], {})).rejects.toMatchObject({ status: 409 });
	await expect(s.cancelarTitulos(substituto(), [], {})).rejects.toMatchObject({ status: 422 });
	await expect(s.previa(substituto({ tipo: '0' }), {})).rejects.toMatchObject({ status: 422 });
	expect(titulo.excluirReceberGerado).not.toHaveBeenCalled();
});
