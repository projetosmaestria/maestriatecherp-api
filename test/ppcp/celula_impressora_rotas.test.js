/*
 * Rotas de /celula_trabalho/impressora: imprimir etiqueta exige a permissão 400.08 (Imprimir Etiquetas), conferida antes
 * de chegar ao controller; consultar a impressora da própria célula pede só o login. Controller e permissão simulados.
 */
jest.mock('../../middlewares/verificarjwt', () => (req, res, next) => { req.userId = 9; next(); });
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../controllers/ppcp/celula_impressora', () => ({
	doUsuario: jest.fn((req, res) => res.status(200).json({ ok: true })),
	imprimir: jest.fn((req, res) => res.status(200).json({ ok: true })),
}));

const helper = require('../../utils/helper.util');
const controller = require('../../controllers/ppcp/celula_impressora');
const router = require('../../routes/ppcp/celula_impressora');

/** Passa a requisição pelo router e devolve o status e o corpo da resposta. */
const chamar = (method, url) => new Promise((resolve, reject) => {
	const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(corpo) { resolve({ status: this.statusCode, corpo }); return this; } };
	res.send = res.json;
	router.handle({ method, url, headers: {}, body: {} }, res, (erro) => reject(erro || new Error('rota não encontrada')));
});

beforeEach(() => jest.clearAllMocks());

test('sem a 400.08 a impressão responde 403 com o caminho da permissão e nada é impresso', async () => {
	helper.verificarPermissao.mockResolvedValue(false);
	const r = await chamar('POST', '/imprimir');
	expect(r.status).toBe(403);
	expect(r.corpo.message).toContain('400 - Lista de Operações');
	expect(r.corpo.message).toContain('Imprimir Etiquetas');
	expect(helper.verificarPermissao).toHaveBeenCalledWith('400.08', 9);
	expect(controller.imprimir).not.toHaveBeenCalled();
});

test('com a 400.08 a impressão chega ao controller', async () => {
	helper.verificarPermissao.mockResolvedValue(true);
	expect((await chamar('POST', '/imprimir')).status).toBe(200);
	expect(controller.imprimir).toHaveBeenCalledTimes(1);
});

test('consultar a impressora da célula pede só o login', async () => {
	helper.verificarPermissao.mockResolvedValue(false);
	expect((await chamar('GET', '/usuario')).status).toBe(200);
	expect(helper.verificarPermissao).not.toHaveBeenCalled();
});
