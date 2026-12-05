/*
 * Conciliação marketplace > conciliar as devoluções (POST /conciliacao_marketplace/contas/:id/devolucao):
 * permissão 465.02 (Processar), conta só de empresa liberada ao usuário, erros da regra (409/422) com a lista e
 * auditoria do lote. Sem banco: a regra (ml.conciliacao.conciliarDevolucao) e as contas são simuladas.
 * Rodar: npx jest test/marketplace/devolucao_controller
 */
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => Number(v) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn() }));
jest.mock('../../services/marketplace/mercado_livre', () => {
	class ErroConciliacao extends Error {
		constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
	}
	class ErroConta extends Error {
		constructor(mensagem, status = 400) { super(mensagem); this.status = status; }
	}
	return {
		contas: { obter: jest.fn(), ErroConta },
		conciliacao: { conciliarDevolucao: jest.fn(), ErroConciliacao },
	};
});
jest.mock('../../services/financeiro/baixa', () => {
	class ErroBaixa extends Error {
		constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
	}
	return { ErroBaixa, banco: { agora: () => ({ data: '2026-12-04' }) } };
});

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const ml = require('../../services/marketplace/mercado_livre');
const controller = require('../../controllers/financeiro/conciliacao_marketplace_conciliacao');

const CONTA = { id: 3, empresa_id: 1, apelido: 'Loja principal', usuario_externo_id: '1234567890' };

function chamar(corpo = { vendas: ['2000001', '2000002'] }, id = '3') {
	const req = { params: { id }, body: corpo, userId: 9 };
	const res = {
		statusCode: 200,
		corpo: null,
		status(c) { this.statusCode = c; return this; },
		json(b) { this.corpo = b; return this; },
	};
	return controller.devolucao(req, res).then(() => res);
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.liberada.mockResolvedValue(true);
	ml.contas.obter.mockResolvedValue(CONTA);
	ml.conciliacao.conciliarDevolucao.mockResolvedValue({
		lote: 15,
		vendas: [{ chave: '2000001', numero: '2000001', pedido: 321 }, { chave: '2000002', numero: '2000002' }],
		creditos: 180.5,
		debitos: 180.5,
	});
	jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => console.error.mockRestore());

test('403 sem a permissão 465.02 (Processar), com o caminho da permissão, sem tocar na conta nem gravar', async () => {
	helper.verificarPermissao.mockResolvedValue(false);
	const res = await chamar();
	expect(res.statusCode).toBe(403);
	expect(helper.verificarPermissao).toHaveBeenCalledWith('465.02', 9);
	expect(res.corpo.message).toMatch(/conciliar as devoluções do marketplace/);
	expect(res.corpo.message).toMatch(/Processar \(465\.02\)/);
	expect(ml.contas.obter).not.toHaveBeenCalled();
	expect(ml.conciliacao.conciliarDevolucao).not.toHaveBeenCalled();
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('404 quando a conta é de empresa (filial) não liberada para o usuário', async () => {
	filiais.liberada.mockResolvedValue(false);
	const res = await chamar();
	expect(res.statusCode).toBe(404);
	expect(filiais.liberada).toHaveBeenCalledWith(expect.anything(), 1);
	expect(res.corpo.message).toMatch(/empresa não liberada/);
	expect(ml.conciliacao.conciliarDevolucao).not.toHaveBeenCalled();
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('404 quando a conta não existe ou o código é inválido', async () => {
	ml.contas.obter.mockResolvedValue(null);
	expect((await chamar()).statusCode).toBe(404);
	expect((await chamar(undefined, 'abc')).statusCode).toBe(404);
	expect(ml.conciliacao.conciliarDevolucao).not.toHaveBeenCalled();
});

test('409 da regra (venda em outra situação ou parâmetros faltando) volta com a lista, sem auditoria', async () => {
	const detalhes = { problemas: ['Venda 2000002: situação Conciliável, não Devolvida.'] };
	ml.conciliacao.conciliarDevolucao.mockRejectedValue(new ml.conciliacao.ErroConciliacao(409, 'Há vendas que não podem ser conciliadas.', detalhes));
	const res = await chamar();
	expect(res.statusCode).toBe(409);
	expect(res.corpo).toEqual({ message: 'Há vendas que não podem ser conciliadas.', detalhes });
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('422 da regra (nenhuma venda escolhida) volta com a mensagem', async () => {
	ml.conciliacao.conciliarDevolucao.mockRejectedValue(new ml.conciliacao.ErroConciliacao(422, 'Escolha as vendas devolvidas.'));
	const res = await chamar({});
	expect(res.statusCode).toBe(422);
	expect(res.corpo.message).toBe('Escolha as vendas devolvidas.');
	expect(ml.conciliacao.conciliarDevolucao).toHaveBeenCalledWith(CONTA, { chaves: undefined, usuarioId: 9 });
});

test('erro inesperado: 500 com mensagem genérica, sem expor o erro interno', async () => {
	ml.conciliacao.conciliarDevolucao.mockRejectedValue(new Error('ER_LOCK_WAIT_TIMEOUT detalhes internos'));
	const res = await chamar();
	expect(res.statusCode).toBe(500);
	expect(res.corpo.message).toBe('Erro ao conciliar as devoluções do marketplace.');
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('sucesso: concilia na conta da rota e registra o lote na auditoria', async () => {
	const res = await chamar();
	expect(res.statusCode).toBe(200);
	expect(ml.conciliacao.conciliarDevolucao).toHaveBeenCalledWith(CONTA, { chaves: ['2000001', '2000002'], usuarioId: 9 });
	expect(res.corpo.message).toBe('2 devolução(ões) conciliada(s) no lote 15.');
	expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	const [, log] = auditoria.registrar.mock.calls[0];
	expect(log).toMatchObject({
		tabela: 'conciliacao_financeiro_marketplace',
		registroId: 15,
		acao: 'I',
		depois: { conta: 'Loja principal (1234567890)', vendas: '2000001 (pedido 321), 2000002', creditos: 180.5, debitos: 180.5 },
		descricao: 'Conciliação de 2 devolução(ões)',
	});
});
