/* Listagem de clientes: o vendedor só recebe a própria carteira, também pelo assistente de IA. Sem banco. */
jest.mock('../../models/geral/cliente', () => { const m = { findAll: jest.fn(async () => []), count: jest.fn(async () => 0) }; return new Proxy(m, { get: (t, k) => (k in t ? t[k] : jest.fn()) }); });
jest.mock('../../models/vendas/colaborador', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'demo', banco: (n) => `demo_${n}`, config: () => undefined }));
const Cliente = require('../../models/geral/cliente');
const helper = require('../../utils/helper.util');
const servico = require('../../services/geral/cliente');

/** Vendedores a que a consulta fica restrita ([] = todos). */
async function restricao({ permissoes = ['001.01'], usuario = {}, ...params }) {
	helper.verificarPermissao.mockImplementation(async (p) => permissoes.includes(p));
	Cliente.count.mockClear();
	await servico.list({ user: { id: 7, tipo: 'V', supervisor: 'N', ...usuario }, somente_total: true, ...params });
	return Cliente.count.mock.calls[0][0].where.filter((c) => c && 'vendedor' in c).map((c) => c.vendedor);
}

test('vendedor sem a 001.18: só os dele, mesmo pedindo os de outro', async () => {
	expect(await restricao({})).toEqual([7]);
	expect(await restricao({ vendedor_id: '9', vendedores: '9', meus: '' })).toEqual([7]);
});

test('com a 001.18, supervisor ou quem não é vendedor: todos, ou só os próprios com meus=1', async () => {
	for (const quem of [{ permissoes: ['001.01', '001.18'] }, { usuario: { supervisor: 'S' } }, { usuario: { tipo: 'A' } }]) {
		expect(await restricao(quem)).toEqual([]);
		expect(await restricao({ ...quem, meus: '1' })).toEqual([7]);
	}
});
