/*
 * Permissões do controller de localidades (controllers/vendas/localidade.js), sem banco: a listagem (GET /localidade)
 * é a consulta dos modais de busca de cidade de outras telas (ex.: cidades do cadastro de projetos) e não exige 369.01;
 * a leitura com o uso e as gravações continuam com as permissões da tela (369.01 a 369.04).
 * Rodar: npx jest test/vendas/localidade_permissao
 */
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../services/vendas/localidade', () => ({
	listar: jest.fn(async () => ({ total: 1, data: [{ id: 1, nome: 'Curitiba', uf: 'PR', ibge: '4106902' }] })),
	ler: jest.fn(async () => ({ id: 1, nome: 'Curitiba', uf: 'PR', ibge: '4106902', uso: [] })),
	gravar: jest.fn(),
	excluir: jest.fn(),
}));

const helper = require('../../utils/helper.util');
const servico = require('../../services/vendas/localidade');
const localidade = require('../../controllers/vendas/localidade');

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

beforeEach(() => jest.clearAllMocks());

test('listagem (modal de busca de cidade) sem 369.01: 200 com a lista', async () => {
	helper.verificarPermissao.mockResolvedValue(false);
	const res = resposta();
	await localidade.index({ query: { texto: 'Curit' }, userId: 4 }, res);
	expect(res.statusCode).toBe(200);
	expect(res.corpo.total).toBe(1);
	expect(servico.listar).toHaveBeenCalledWith({ texto: 'Curit' });
	expect(helper.verificarPermissao).not.toHaveBeenCalled();
});

test('leitura com o uso continua exigindo 369.01', async () => {
	helper.verificarPermissao.mockResolvedValue(false);
	const res = resposta();
	await localidade.read({ params: { id: '1' }, userId: 4 }, res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo.permissao).toBe('369.01');
	expect(servico.ler).not.toHaveBeenCalled();
});

test('gravação continua exigindo 369.02 / exclusão 369.04', async () => {
	helper.verificarPermissao.mockResolvedValue(false);
	const nova = resposta();
	await localidade.create({ body: { nome: 'X' }, params: {}, userId: 4 }, nova);
	expect(nova.statusCode).toBe(403);
	expect(nova.corpo.permissao).toBe('369.02');
	const exclusao = resposta();
	await localidade.delete({ params: { id: '1' }, userId: 4 }, exclusao);
	expect(exclusao.statusCode).toBe(403);
	expect(exclusao.corpo.permissao).toBe('369.04');
	expect(servico.gravar).not.toHaveBeenCalled();
	expect(servico.excluir).not.toHaveBeenCalled();
});
