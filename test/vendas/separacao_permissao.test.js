/*
 * Separar produtos pelo SAX Web (POST /movimento_pro_orca/separacao): exige 019.18 na API, antes de ler ou gravar.
 * Rodar: npx jest test/vendas/separacao_permissao.test.js
 */
jest.mock('../../databases/sq_principal', () => ({
	define: jest.fn(() => ({})), transaction: jest.fn(), query: jest.fn(async () => []), literal: (x) => x, fn: jest.fn(), col: jest.fn(),
}));
jest.mock('../../services/vendas/movimento_pro_orca', () => new Proxy({}, { get: (alvo, nome) => (alvo[nome] = alvo[nome] || jest.fn(async () => ({}))) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => false) }));

const banco = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const separacao = require('../../controllers/vendas/movimento_pro_orca');

test('sem 019.18: 403 com o caminho da permissão e nada gravado', async () => {
	const res = { statusCode: 200 };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	await separacao.salvarSeparacao({ userId: 3, body: { pedido_id: 10, produtos: [{}] }, headers: {} }, res);
	expect(helper.verificarPermissao).toHaveBeenCalledWith('019.18', 3);
	expect(res.statusCode).toBe(403);
	expect(res.corpo.message).toMatch(/Separar produtos \(019\.18\)/);
	expect(banco.transaction).not.toHaveBeenCalled();
});
