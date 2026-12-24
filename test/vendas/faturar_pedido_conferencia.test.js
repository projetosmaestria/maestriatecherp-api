/*
 * Faturar pedido (etapa 1 do faturamento de saída), sem banco: conferência do que o faturamento precisa (422 com a
 * lista dos problemas) e o controller (403 sem 019.16, 404 de empresa não liberada, 409 do bloqueio de venda com o
 * caminho da 017.21, 201 com a nota).
 * Rodar: npx jest test/vendas/faturar_pedido_conferencia
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockTr = { CODIGO: 1, NOME: 'VENDA', ENT_SAI: 'S', TIPO: 'V', ATIVA: 'S', PRODUTOS: 'S', SERVICOS: 'S', MOV_ESTOQUE: 'SSSSSSSSSS', GERA_FINANCEIRO: 'S', CENTRO_CUSTO: 10, SETOR: 1, VERIF_SEPAR_PROD: 'N' };
const mockSerie = { CODIGO: 1, NOME: 'NF', FILIAL: 1 };

const mockBanco = { planoAtivo: 'S', fisJur: 'J' };
jest.mock('../../databases/sq_financeiro', () => ({
	query: jest.fn(async (sql) => {
		if (/plano_financeiro/.test(sql)) return [{ NOME: 'VENDAS', ATIVO: mockBanco.planoAtivo }];
		if (/cad_clie/.test(sql)) return [{ CODIGO: 2, FIS_JUR: mockBanco.fisJur }];
		return [];
	}),
	define: jest.fn(() => ({})),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), transaction: jest.fn(), define: jest.fn(() => ({})) }));
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn() }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn() }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn() }));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../services/vendas/faturar_pedido/dados', () => {
	const real = jest.requireActual('../../services/vendas/faturar_pedido/dados');
	return { ...real, transacao: jest.fn(async () => mockTr), serie: jest.fn(async () => mockSerie) };
});
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ validar: jest.fn(async () => []), listar: jest.fn(async () => []) }));

const transacaoVenda = require('../../services/fiscal/tributacao/transacao_venda');
const { conferir, gravarTitulos, ErroFaturar } = require('../../services/vendas/faturar_pedido/gravacao');

const pedido = (extra = {}) => ({
	pedido: { CODIGO: 702, TIPO: '1', SITUACAO: 'AI', FILIAL: 1, TRANSACAO: 1, SETOR: 0, CLIENTE: 2, ...extra.pedido },
	produtos: extra.produtos || [{ SEQUENCIA: 1, PRODUTO: 50, APROVADO: 'A', QUANTIDADE: 10, QTDE_MOV: 0, QTDE_SEPARADA: 0, UNITARIO: 5, DESCONTO: 0, TIPO_PRODUTO: 0 }],
	servicos: [], parcelas: extra.parcelas || [{ CODIGO: 1, VALOR: 50, VENCIMENTO: '2026-12-30' }], lotes: [], vendedores: [3], empresa: extra.empresa || {}, parametros: {},
});
const erroDe = async (d, corpo = {}) => {
	try { await conferir(d, { serie: 1, ...corpo }, { req: {} }); } catch (e) { return e; }
	return null;
};

beforeEach(() => { mockBanco.planoAtivo = 'S'; mockBanco.fisJur = 'J'; delete mockTr.TIPO_PESSOA; transacaoVenda.validar.mockClear(); Object.assign(mockTr, { ENT_SAI: 'S', TIPO: 'V', ATIVA: 'S', VERIF_SEPAR_PROD: 'N', CENTRO_CUSTO: 10 }); mockSerie.FILIAL = 1; });

test('pedido em condições: devolve os itens e o setor da transação', async () => {
	const c = await conferir(pedido(), { serie: 1 }, { req: {} });
	expect(c.produtos).toHaveLength(1);
	expect(c.produtos[0].quantidade).toBe(10);
	expect(c.setor).toBe(1);
	expect(c.plano).toBe(10);
	expect(transacaoVenda.validar).toHaveBeenCalledWith(expect.objectContaining({ codigo: 1, filial: 1, conferirVendedor: true }));
});

test('faturamento parcial pela quantidade escolhida', async () => {
	const c = await conferir(pedido(), { serie: 1, itens: [{ tipo: 'P', sequencia: 1, quantidade: 4 }] }, { req: {} });
	expect(c.produtos[0].quantidade).toBe(4);
});

test('422 lista todos os problemas de uma vez', async () => {
	mockTr.ENT_SAI = 'E';
	mockSerie.FILIAL = 2;
	const e = await erroDe(pedido({ pedido: { SITUACAO: 'EA' }, parcelas: [] }), { itens: [{ tipo: 'P', sequencia: 1, quantidade: 11 }] });
	expect(e).toBeInstanceOf(ErroFaturar);
	expect(e.status).toBe(422);
	expect(e.erros.join(' | ')).toMatch(/situação EA/);
	expect(e.erros.join(' | ')).toMatch(/não é de venda/);
	expect(e.erros.join(' | ')).toMatch(/outra empresa/);
	expect(e.erros.join(' | ')).toMatch(/passa do que falta/);
});

test('contrato não é faturado aqui', async () => {
	const e = await erroDe(pedido({ pedido: { TIPO: '4' } }));
	expect(e.erros[0]).toMatch(/contratos/);
});

test('sem parcelas com financeiro: 422', async () => {
	const e = await erroDe(pedido({ parcelas: [] }));
	expect(e.erros.join(' ')).toMatch(/não tem parcelas/);
});

test('transação que confere a separação sem nada separado: nada a faturar', async () => {
	mockTr.VERIF_SEPAR_PROD = 'S';
	const e = await erroDe(pedido());
	expect(e.erros.join(' ')).toMatch(/ainda não foram separados/);
});

test('empresa que não fatura valor zero', async () => {
	const d = pedido({ empresa: { FATURAR_ITENS_VALOR_ZERO: 'N' } });
	d.produtos[0].UNITARIO = 0;
	const e = await erroDe(d);
	expect(e.erros.join(' ')).toMatch(/valor zero/);
});

test('sem série escolhida', async () => {
	const e = await erroDe(pedido(), { serie: 0 });
	expect(e.erros.join(' ')).toMatch(/Escolha a série/);
});

test('pedido fulfillment não é faturado', async () => {
	const e = await erroDe(pedido({ pedido: { MERCADOLIVRE_FULFILLMENT: 'S' } }));
	expect(e.erros.join(' ')).toMatch(/fulfillment/);
});

test('transação só para pessoa física com cliente jurídico', async () => {
	mockTr.TIPO_PESSOA = 'FISICA';
	const e = await erroDe(pedido());
	expect(e.erros.join(' ')).toMatch(/só para pessoa física/);
	mockTr.TIPO_PESSOA = 'INDIFERENTE';
	await expect(conferir(pedido(), { serie: 1 }, { req: {} })).resolves.toBeTruthy();
});

test('plano financeiro inativo', async () => {
	mockBanco.planoAtivo = 'N';
	const e = await erroDe(pedido());
	expect(e.erros.join(' ')).toMatch(/está inativo/);
});

test('parcela do pedido com o ano errado (21/02/0027): 422 com a parcela, antes de gravar os títulos', async () => {
	const nucleoSaida = require('../../services/vendas/nota_saida_nucleo');
	const gravar = jest.spyOn(nucleoSaida, 'gravarTitulosReceber').mockResolvedValue([]);
	const titulos = (vencimento) => gravarTitulos({}, {
		ds: [pedido({ parcelas: [{ CODIGO: 1, PARCELA: 1, VALOR: 25, VENCIMENTO: '2027-01-21' }, { CODIGO: 2, PARCELA: 2, VALOR: 25, VENCIMENTO: vencimento }] })],
		c: { tr: {}, filial: 1, serie: mockSerie, plano: 10 }, nf: 1, numero: 1, total: 50, extras: {}, hoje: { data: '2026-12-24', competencia: '12/2026' },
	});
	const e = await titulos('0027-02-21').catch((x) => x);
	expect(e).toBeInstanceOf(ErroFaturar);
	expect(e.status).toBe(422);
	expect(e.erros).toEqual(['Parcela 2: O vencimento 21/02/0027 é inválido: o ano deve ser de 2020 a 2099.']);
	expect(gravar).not.toHaveBeenCalled();
	await titulos('2027-02-21');
	expect(gravar).toHaveBeenCalledTimes(1);
	gravar.mockRestore();
});

describe('rastreabilidade digitada no item', () => {
	const rastreabilidade = { lote: 'L1', fabricacao: '2026-01-10', validade: '2027-01-10' };
	const { rastrosDigitados } = require('../../services/vendas/faturar_pedido/gravacao');
	const ligado = () => ({ ...pedido(), parametros: { INFORMAR_RASTREABILIDADE_VENDAS: 'S' } });

	test('vale a quantidade que está sendo faturada; sem o parâmetro, recusa', async () => {
		const itens = [{ tipo: 'P', sequencia: 1, quantidade: 4, rastreabilidade }];
		const c = await conferir(ligado(), { serie: 1, itens }, { req: {} });
		expect(c.produtos[0].rastro).toEqual({ numeroLote: 'L1', quantidade: 4, fabricacao: '2026-01-10', validade: '2027-01-10' });
		expect((await erroDe(pedido(), { itens })).erros).toEqual([expect.stringMatching(/Informar rastreabilidade nas vendas/)]);
		expect((await conferir(ligado(), { serie: 1 }, { req: {} })).produtos[0].rastro).toBeNull();
	});
	test('incompleta: 422; quantidade maior que a do item: aviso', async () => {
		expect((await erroDe(ligado(), { itens: [{ tipo: 'P', sequencia: 1, rastreabilidade: { lote: 'L1' } }] })).erros).toHaveLength(2);
		const c = await conferir(ligado(), { serie: 1, itens: [{ tipo: 'P', sequencia: 1, quantidade: 4, rastreabilidade: { ...rastreabilidade, quantidade: 5 } }] }, { req: {} });
		expect(c.pedidos[0].avisos).toHaveLength(1);
	});
	test('vários pedidos: cada rastro no seu pedido; serviço não tem', () => {
		const corpo = { itens: [{ pedido: 7, sequencia: 1, rastreabilidade }, { pedido: 8, sequencia: 1 }, { pedido: 7, tipo: 'S', sequencia: 2, rastreabilidade }] };
		expect([...rastrosDigitados(corpo, 7, false).keys()]).toEqual(['P:1']);
		expect(rastrosDigitados(corpo, 8, false).size).toBe(0);
	});
});

describe('dados do veículo no item', () => {
	const dados_veiculo = require('../financeiro/dados_veiculo_exemplo');
	const itens = (extra) => [{ tipo: 'P', sequencia: 1, quantidade: 1, ...extra }];

	test('lidos no produto faturado, sem depender de parâmetro; sem informar, nada', async () => {
		const c = await conferir(pedido(), { serie: 1, itens: itens({ dados_veiculo }) }, { req: {} });
		expect(c.produtos[0].veiculo).toMatchObject({ chassi: '9BWZZZ377VT004251' });
		expect(c.pedidos[0].avisos).toEqual([]);
		expect((await conferir(pedido(), { serie: 1, itens: itens() }, { req: {} })).produtos[0].veiculo).toBeNull();
	});
	test('incompletos: 422; mais de uma unidade no item: aviso', async () => {
		expect((await erroDe(pedido(), { itens: itens({ dados_veiculo: { ...dados_veiculo, ano_modelo: '' } }) })).erros).toEqual([expect.stringMatching(/informe: ano do modelo/)]);
		const c = await conferir(pedido(), { serie: 1, itens: itens({ quantidade: 4, dados_veiculo }) }, { req: {} });
		expect(c.pedidos[0].avisos).toEqual([expect.stringMatching(/um veículo \(chassi\) por item/)]);
	});
});
