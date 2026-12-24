/*
 * Controller da nota de saída manual (POST /faturamentos/saida e /saida/previa), sem banco: 403 sem a 031.01 com o
 * caminho, 201 com a nota, 403/409/422 do serviço com o caminho da permissão.
 * Rodar: npx jest test/vendas/nota_saida_controller
 */
const mockPode = { acessar: true };
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (c) => (c === '031.01' ? mockPode.acessar : true)) }));
jest.mock('../../services/estoque/movimento', () => ({ responderErro: () => false }));
jest.mock('../../services/vendas/nota_saida', () => {
	class ErroNotaSaida extends Error { constructor(status, m, erros = [], extra = {}) { super(m); this.status = status; this.erros = erros; this.extra = extra; } }
	return {
		ErroNotaSaida, PERMISSOES: { acessar: { codigo: '031.01', nome: 'Acessar' }, teto: { codigo: '115.22', nome: 'Lançamentos acima do teto de gastos' } },
		previa: jest.fn(async () => ({ pode_gravar: true })), gravar: jest.fn(),
	};
});
jest.mock('../../services/vendas/nota_saida/composicao', () => ({ doProduto: jest.fn(async () => [{ subproduto: 143, quantidade: 4 }]) }));

const composicao = require('../../services/vendas/nota_saida/composicao');
const servico = require('../../services/vendas/nota_saida');
const controller = require('../../controllers/financeiro/nota_saida');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const req = (body = {}) => ({ body, userId: 3 });

beforeEach(() => { mockPode.acessar = true; servico.gravar.mockReset(); });

test('403 sem a 031.01 nas duas rotas, com o caminho de Saídas', async () => {
	mockPode.acessar = false;
	for (const acao of ['previa', 'gravar']) {
		const res = resposta();
		await controller[acao](req(), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao.codigo).toBe('031.01');
		expect(res.corpo.caminho).toMatch(/031 - Saídas/);
	}
	expect(servico.gravar).not.toHaveBeenCalled();
});

test('201 com a nota gravada', async () => {
	servico.gravar.mockResolvedValue({ nota: 555, numero: 101, serie: { nome: 'NF' }, total: 100, titulos: [], avisos: [] });
	const res = resposta();
	await controller.gravar(req({ filial: 1 }), res);
	expect(res.statusCode).toBe(201);
	expect(res.corpo).toMatchObject({ nota: 555, numero: 101, message: 'Nota NF-101 gravada.' });
});

test('403 do serviço com o caminho da permissão (033 e 115)', async () => {
	servico.gravar.mockRejectedValueOnce(new servico.ErroNotaSaida(403, 'Sem permissão para alterar os tributos.', [], { permissao: { codigo: '033.19', nome: 'Alterar tributos do Faturamento' } }));
	let res = resposta();
	await controller.gravar(req(), res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo.permissao.caminho).toMatch(/033 - Gerenciador de faturamentos/);
	servico.gravar.mockRejectedValueOnce(new servico.ErroNotaSaida(403, 'Sem permissão para ratear.', [], { permissao: { codigo: '115.21', nome: 'Ratear' } }));
	res = resposta();
	await controller.gravar(req(), res);
	expect(res.corpo.permissao.caminho).toMatch(/115 - Geral/);
});

test('422 e 409 repassam a lista', async () => {
	servico.gravar.mockRejectedValueOnce(new servico.ErroNotaSaida(422, 'a b', ['a', 'b']));
	let res = resposta();
	await controller.gravar(req(), res);
	expect(res.statusCode).toBe(422);
	expect(res.corpo.erros).toEqual(['a', 'b']);
	servico.gravar.mockRejectedValueOnce(new servico.ErroNotaSaida(409, 'Venda bloqueada para este cliente.', ['Vencidos'], { codigo: 'credito', pode_liberar: true, permissao: null }));
	res = resposta();
	await controller.gravar(req(), res);
	expect(res.statusCode).toBe(409);
	expect(res.corpo).toMatchObject({ codigo: 'credito', pode_liberar: true });
});

test('erro inesperado: 500 sem gravar nada', async () => {
	servico.gravar.mockRejectedValueOnce(new Error('falha'));
	const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
	const res = resposta();
	await controller.gravar(req(), res);
	expect(res.statusCode).toBe(500);
	expect(res.corpo.message).toMatch(/Nada foi gravado/);
	spy.mockRestore();
});

test('composição do item: 403 sem a 031.01, 422 sem quantidade válida e a lista com a quantidade em vírgula', async () => {
	const pedir = async (quantidade) => { const res = resposta(); await controller.composicao({ params: { produto: '144' }, query: { quantidade, unidade: 'CX' }, userId: 3 }, res); return res; };
	mockPode.acessar = false;
	expect((await pedir('2')).statusCode).toBe(403);
	mockPode.acessar = true;
	expect((await pedir('0')).statusCode).toBe(422);
	expect((await pedir('x')).statusCode).toBe(422);
	expect(composicao.doProduto).not.toHaveBeenCalled();
	expect((await pedir('1,5')).corpo).toEqual({ componentes: [{ subproduto: 143, quantidade: 4 }] });
	expect(composicao.doProduto).toHaveBeenCalledWith(144, { quantidade: 1.5, unidade: 'CX' });
});
