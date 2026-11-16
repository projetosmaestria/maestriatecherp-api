/*
 * Cartões corporativos: controllers (controllers/financeiro/cartao_corporativo.js, cartao_compra.js, cartao_fatura.js),
 * sem banco — 403 sem a função da 1035 (nada gravado, sem auditoria), filial não liberada (404), auditoria nas gravações,
 * 422/409 vindos do serviço com a lista, escopo do portador sem a 1035.10 e filtro avançado inválido (422).
 * Rodar: npx jest test/financeiro/cartao_corporativo_controller.test.js
 */
jest.mock('../../databases/sq_financeiro', () => ({
	query: jest.fn(async () => []), escape: (v) => `'${String(v).replace(/'/g, "''")}'`, transaction: jest.fn(),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async (req, col) => ` AND ${col} IN (1)`), where: jest.fn(async () => ({})),
}));
jest.mock('../../services/financeiro/cartao_corporativo', () => {
	const { ErroCartao } = jest.requireActual('../../services/financeiro/cartao_corporativo/comum');
	return {
		ErroCartao,
		calendario: jest.requireActual('../../services/financeiro/cartao_corporativo/calendario'),
		comum: { lerCartao: jest.fn(), lerPortador: jest.fn(), limite: jest.fn(async () => ({})), portadoresDoColaborador: jest.fn(async () => [7]), competenciaBr: (c) => `${c.slice(5)}/${c.slice(0, 4)}` },
		cartoes: { ROTULOS: { descricao: 'Descrição' }, detalhe: jest.fn(), incluir: jest.fn(), alterar: jest.fn(), excluir: jest.fn(), textoPortadores: () => '' },
		compras: { ROTULOS: { descricao: 'Descrição' }, capturar: jest.fn(async () => []), detalhe: jest.fn(), lancar: jest.fn(), alterar: jest.fn(), excluir: jest.fn(), normalizar: jest.fn() },
		faturas: { detalhe: jest.fn(), fechar: jest.fn(), reabrir: jest.fn(), pagar: jest.fn(), estornar: jest.fn(), lancarAvulso: jest.fn(), excluirAvulso: jest.fn(), NOMES_TIPO: {} },
		conferencia: { situacao: jest.fn(), importar: jest.fn(), lancar: jest.fn(), ignorar: jest.fn() },
	};
});

const db = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/financeiro/cartao_corporativo');
const cartoes = require('../../controllers/financeiro/cartao_corporativo');
const compras = require('../../controllers/financeiro/cartao_compra');
const faturas = require('../../controllers/financeiro/cartao_fatura');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.send = (j) => { res.corpo = j; return res; };
	res.setHeader = () => res;
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 5, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const cartao = (x = {}) => ({ id: 1, filial: 1, descricao: 'Visa Teste', portadores: [], ...x });

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	db.query.mockImplementation(async () => [{ total: 0, soma: 0 }]);
});

describe('403 sem a permissão: nada gravado e sem auditoria', () => {
	test.each([
		['novo cartão', '1035.02', cartoes.create, () => servico.cartoes.incluir],
		['alterar cartão', '1035.03', cartoes.update, () => servico.cartoes.alterar],
		['excluir cartão', '1035.04', cartoes.delete, () => servico.cartoes.excluir],
		['lançar compra', '1035.06', compras.create, () => servico.compras.lancar],
		['excluir compra', '1035.04', compras.delete, () => servico.compras.excluir],
		['fechar fatura', '1035.07', faturas.fechar, () => servico.faturas.fechar],
		['reabrir fatura', '1035.07', faturas.reabrir, () => servico.faturas.reabrir],
		['lançar encargo', '1035.07', faturas.lancarItem, () => servico.faturas.lancarAvulso],
		['pagar fatura', '1035.08', faturas.pagar, () => servico.faturas.pagar],
		['estornar pagamento', '1035.08', faturas.estornar, () => servico.faturas.estornar],
		['importar arquivo da fatura', '1035.09', faturas.importar, () => servico.conferencia.importar],
	])('%s exige %s', async (_nome, codigo, fn, gravacao) => {
		negar(codigo);
		const res = await pedir(fn, { params: { id: '1' }, body: { filial: 1 } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain(`(${codigo})`);
		expect(res.corpo.message).toContain('1035 - Cartões corporativos');
		expect(gravacao()).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('consultar exige 1035.01', async () => {
		negar('1035.01');
		expect((await pedir(cartoes.index)).statusCode).toBe(403);
		expect((await pedir(compras.index)).statusCode).toBe(403);
		expect((await pedir(faturas.index)).statusCode).toBe(403);
	});
});

describe('filial (empresa) do cartão', () => {
	test('cartão de empresa não liberada responde 404 ao ler, alterar e excluir', async () => {
		servico.cartoes.detalhe.mockResolvedValue(cartao({ filial: 2 }));
		expect((await pedir(cartoes.read, { params: { id: '1' } })).statusCode).toBe(404);
		expect((await pedir(cartoes.update, { params: { id: '1' }, body: { filial: 1 } })).statusCode).toBe(404);
		expect((await pedir(cartoes.delete, { params: { id: '1' } })).statusCode).toBe(404);
		expect(servico.cartoes.alterar).not.toHaveBeenCalled();
		expect(servico.cartoes.excluir).not.toHaveBeenCalled();
	});

	test('novo cartão em empresa não liberada: 422', async () => {
		const res = await pedir(cartoes.create, { body: { filial: 2 } });
		expect(res.statusCode).toBe(422);
		expect(servico.cartoes.incluir).not.toHaveBeenCalled();
	});

	test('a listagem aplica a condição de filial e o escopo do portador sem a 1035.10', async () => {
		negar('1035.10');
		await pedir(compras.index, { query: { limit: '10' } });
		const sqls = db.query.mock.calls.map((c) => c[0]);
		expect(sqls.some((s) => /cc\.FILIAL IN \(1\)/.test(s) && /x\.PORTADOR_ID IN \(:escopo\)/.test(s))).toBe(true);
		expect(db.query.mock.calls.find((c) => /PORTADOR_ID IN/.test(c[0]))[1].replacements.escopo).toEqual([7]);
	});

	test('compra de outro portador sem a 1035.10: 404', async () => {
		negar('1035.10');
		servico.compras.detalhe.mockResolvedValue({ id: 3, filial: 1, portador: 9, anexos: [] });
		expect((await pedir(compras.read, { params: { id: '3' } })).statusCode).toBe(404);
	});

	test('fatura de cartão de empresa não liberada: 404', async () => {
		servico.faturas.detalhe.mockResolvedValue({ id: 10, cartao: 1, cartao_dados: cartao({ filial: 3 }) });
		expect((await pedir(faturas.read, { params: { id: '10' } })).statusCode).toBe(404);
	});
});

describe('gravações: auditoria e erros de regra', () => {
	test('novo cartão grava a auditoria (I) com os rótulos da tela', async () => {
		servico.cartoes.incluir.mockResolvedValue({ id: 4, depois: cartao({ id: 4 }) });
		const res = await pedir(cartoes.create, { body: { filial: 1, descricao: 'Visa Teste' } });
		expect(res.statusCode).toBe(201);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cartao_corporativo', acao: 'I', registroId: 4, rotulos: expect.any(Object), depois: expect.objectContaining({ descricao: 'Visa Teste' }) }));
	});

	test('excluir é tudo ou nada: 409 do serviço com a lista e sem auditoria', async () => {
		servico.cartoes.detalhe.mockResolvedValue(cartao());
		servico.cartoes.excluir.mockRejectedValue(new servico.ErroCartao(409, 'Cartão com compras ou faturas não é excluído: inative-o. Nenhum cartão foi excluído.', ['1 - Visa Teste: 2 compra(s) e 1 fatura(s)']));
		const res = await pedir(cartoes.delete, { params: { id: '1,2' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.erros).toEqual(['1 - Visa Teste: 2 compra(s) e 1 fatura(s)']);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('422 do serviço chega com todos os problemas', async () => {
		servico.compras.lancar.mockRejectedValue(new servico.ErroCartao(422, 'a b', ['a', 'b']));
		const res = await pedir(compras.create, { body: { cartao: 0 } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['a', 'b']);
	});

	test('excluir compra registra um E para cada uma, depois de excluir', async () => {
		servico.compras.excluir.mockResolvedValue([{ id: 3, descricao: 'X', anexos: [] }, { id: 4, descricao: 'Y', anexos: [] }]);
		const res = await pedir(compras.delete, { params: { id: '3,4' } });
		expect(res.statusCode).toBe(200);
		expect(auditoria.registrar.mock.calls.map((c) => [c[1].tabela, c[1].acao, c[1].registroId])).toEqual([['cartao_compra', 'E', 3], ['cartao_compra', 'E', 4]]);
	});

	test('fechar e pagar registram a alteração da fatura (A)', async () => {
		const f = { id: 10, cartao: 1, competencia: '2026-11', cartao_dados: cartao(), situacao: 'fechada', total: 100 };
		servico.faturas.fechar.mockResolvedValue({ antes: { ...f, situacao: 'aberta' }, depois: f, titulo: 500, avisos: [] });
		expect((await pedir(faturas.fechar, { params: { id: '10' } })).statusCode).toBe(200);
		servico.faturas.pagar.mockResolvedValue({ antes: f, depois: { ...f, situacao: 'parcial', pago: 60 }, pagamento: { conta: { nome: 'BB' }, depois: { valor_pago: 60 }, parcial: { restante: 40 }, fatura_seguinte: { competencia: '2026-12' } } });
		expect((await pedir(faturas.pagar, { params: { id: '10' }, body: { valor: 60 } })).statusCode).toBe(200);
		const [fechar, pagar] = auditoria.registrar.mock.calls.map((c) => c[1]);
		expect(fechar).toMatchObject({ tabela: 'cartao_fatura', acao: 'A', registroId: 10, descricao: expect.stringMatching(/fechada \(título 500\)/) });
		expect(pagar.descricao).toMatch(/parcial; saldo de R\$ 40,00 para a fatura 12\/2026/);
	});

	test('filtro avançado inválido na listagem: 422', async () => {
		const res = await pedir(cartoes.index, { query: { avancado: '{"op":"E","itens":[{"campo":"nao_existe","operador":"igual","valor":1}]}' } });
		expect(res.statusCode).toBe(422);
	});
});
