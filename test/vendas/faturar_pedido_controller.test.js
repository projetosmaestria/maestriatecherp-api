/*
 * Controller de faturar pedido (GET/POST /pedidos_venda/:id/faturar), sem banco: 403 sem a 019.16, 404 para pedido de
 * empresa não liberada, 409 do bloqueio de venda com o caminho da 017.21 e 201 com a nota.
 * Rodar: npx jest test/vendas/faturar_pedido_controller
 */
const mockPode = { liberada: true };
const mockFilial = { liberada: true };

jest.mock('../../controllers/vendas/pedido_venda', () => ({
	interno: {
		pode: jest.fn(async (p) => (p.codigo === '019.16' ? mockPode.liberada : false)),
		semPermissao: jest.fn((res, acao, p) => res.status(403).json({ message: `Você não tem permissão para ${acao}.`, permissao: p })),
		podeVer: jest.fn(async () => true),
		registroParaAcao: jest.fn(async (c) => (c === 702 ? { codigo: 702, filial: 1 } : null)),
	},
}));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => mockFilial.liberada) }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v }));
jest.mock('../../services/estoque/movimento', () => ({ responderErro: () => false }));
jest.mock('../../services/vendas/faturar_pedido', () => {
	class ErroFaturar extends Error { constructor(status, m, erros = [], extra = {}) { super(m); this.status = status; this.erros = erros; this.extra = extra; } }
	return { ErroFaturar, previa: jest.fn(async () => ({ pedido: { codigo: 702 } })), faturar: jest.fn() };
});

const servico = require('../../services/vendas/faturar_pedido');
const controller = require('../../controllers/vendas/pedido_venda_faturar');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const req = (id = 702, body = {}) => ({ params: { id }, query: {}, body, userId: 3 });

beforeEach(() => { mockPode.liberada = true; mockFilial.liberada = true; servico.faturar.mockReset(); });

test('403 sem a 019.16, nas duas rotas', async () => {
	mockPode.liberada = false;
	for (const acao of ['previa', 'faturar']) {
		const res = resposta();
		await controller[acao](req(), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao.codigo).toBe('019.16');
	}
	expect(servico.faturar).not.toHaveBeenCalled();
});

test('404 para pedido de empresa não liberada', async () => {
	mockFilial.liberada = false;
	const res = resposta();
	await controller.faturar(req(), res);
	expect(res.statusCode).toBe(404);
	expect(servico.faturar).not.toHaveBeenCalled();
});

test('404 para pedido que não existe', async () => {
	const res = resposta();
	await controller.previa(req(999), res);
	expect(res.statusCode).toBe(404);
});

test('prévia informa se pode liberar o crédito', async () => {
	const res = resposta();
	await controller.previa(req(), res);
	expect(res.corpo.permissoes).toEqual({ liberar_credito: false });
});

test('409 do bloqueio de venda leva os motivos e o caminho da 017.21', async () => {
	servico.faturar.mockRejectedValue(new servico.ErroFaturar(409, 'Venda bloqueada para este cliente.', ['Limite de crédito excedido'],
		{ codigo: 'credito', motivos: ['Limite de crédito excedido'], pode_liberar: false, permissao: { codigo: '017.21', nome: 'Liberar venda' } }));
	const res = resposta();
	await controller.faturar(req(), res);
	expect(res.statusCode).toBe(409);
	expect(res.corpo.codigo).toBe('credito');
	expect(res.corpo.motivos).toEqual(['Limite de crédito excedido']);
	expect(res.corpo.permissao.caminho).toMatch(/017 - /);
});

test('422 com a lista de problemas', async () => {
	servico.faturar.mockRejectedValue(new servico.ErroFaturar(422, 'a b', ['a', 'b']));
	const res = resposta();
	await controller.faturar(req(), res);
	expect(res.statusCode).toBe(422);
	expect(res.corpo.erros).toEqual(['a', 'b']);
});

test('201 com a nota gravada', async () => {
	servico.faturar.mockResolvedValue({ nota: 99257, numero: 14, serie: { codigo: 1, nome: 'NF' }, total: 10, titulos: [], avisos: [] });
	const res = resposta();
	await controller.faturar(req(702, { transacao: 1, serie: 1 }), res);
	expect(res.statusCode).toBe(201);
	expect(res.corpo.message).toBe('Pedido faturado na nota NF-14.');
	expect(servico.faturar).toHaveBeenCalledWith(702, { transacao: 1, serie: 1 }, expect.objectContaining({ req: expect.anything() }));
});
