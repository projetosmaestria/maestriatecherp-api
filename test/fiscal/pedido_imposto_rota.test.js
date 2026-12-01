/*
 * /pedido/imposto (services/vendas/pedidos.js imposto + controllers/vendas/pedido.js): por padrão usa o serviço de
 * tributação da API (formato antigo), sem nenhuma chamada ao Delphi. Banco não é acessado.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../services/fiscal/tributacao', () => {
	class ErroCalculo extends Error { constructor(m, s = 422, d = []) { super(m); this.status = s; this.detalhes = d; } }
	return { ErroCalculo, pedidoAntigo: { calcular: jest.fn() } };
});

const tributacao = require('../../services/fiscal/tributacao');
const PedidoService = require('../../services/vendas/pedidos');
const controller = require('../../controllers/vendas/pedido');

const resposta = () => {
	const res = { statusCode: 200 };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((b) => { res.body = b; return res; });
	res.send = res.json;
	return res;
};

afterEach(() => { jest.restoreAllMocks(); });

test('padrão: calcula pelo serviço da API, com o req (filiais)', async () => {
	tributacao.pedidoAntigo.calcular.mockResolvedValue({ base_icms: 10, produtos: [] });
	const req = { body: { filial_id: 1 }, userId: 2 };
	const res = resposta();
	await controller.imposto(req, res);
	expect(tributacao.pedidoAntigo.calcular).toHaveBeenCalledWith(req.body, { req });
	expect(res.body).toEqual({ base_icms: 10, produtos: [] });
});

test('o serviço não tem repasse ao Delphi: mesmo com IMPOSTO_DELPHI=S calcula pela API', async () => {
	process.env.IMPOSTO_DELPHI = 'S';
	tributacao.pedidoAntigo.calcular.mockResolvedValue({ origem: 'api' });
	expect(PedidoService.impostoDelphi).toBeUndefined();
	expect(await PedidoService.imposto({ filial_id: 1 })).toEqual({ origem: 'api' });
	delete process.env.IMPOSTO_DELPHI;
});

test('erros: 422/404 com erro, message e erros (os consumidores conferem `erro`); falha inesperada 503', async () => {
	tributacao.pedidoAntigo.calcular.mockRejectedValue(new tributacao.ErroCalculo('Não foi possível calcular os impostos', 422, ['Informe ao menos um produto']));
	const res = resposta();
	await controller.imposto({ body: {} }, res);
	expect(res.statusCode).toBe(422);
	expect(res.body).toEqual({ erro: 'Não foi possível calcular os impostos', message: 'Não foi possível calcular os impostos', erros: ['Informe ao menos um produto'] });
	tributacao.pedidoAntigo.calcular.mockRejectedValue(new Error('timeout'));
	jest.spyOn(console, 'error').mockImplementation(() => {});
	const r2 = resposta();
	await controller.imposto({ body: {} }, r2);
	expect(r2.statusCode).toBe(503);
	expect(r2.body.erro).toBeTruthy();
});
