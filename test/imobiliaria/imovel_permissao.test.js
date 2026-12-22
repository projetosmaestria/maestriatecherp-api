/*
 * Imóveis / Boxes: o cadastro é o mesmo na Imobiliária (445) e no Shopping (704); basta a função em um dos dois itens.
 * Rodar: npx jest test/imobiliaria/imovel_permissao
 */
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/parametros_cliente', () => ({}));
jest.mock('../../controllers/imobiliaria/imovel_filtros', () => ({ permitido: jest.fn(async () => () => true) }));
jest.mock('../../services/imobiliaria/imovel', () => {
	class ErroImovel extends Error {}
	return new Proxy({ ErroImovel }, { get: (alvo, nome) => (nome in alvo ? alvo[nome] : (alvo[nome] = jest.fn(async () => { throw new Error('chegou ao serviço'); }))) });
});

const helper = require('../../utils/helper.util');
const imovel = require('../../controllers/imobiliaria/imovel');

const comPermissoes = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => codigos.includes(c));
async function relatorio() {
	const res = { statusCode: 200 };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	await imovel.relatorio({ userId: 7, query: {}, params: {}, body: {} }, res);
	return res;
}

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));

test.each(['445.05', '704.05'])('com a %s passa da permissão', async (codigo) => {
	comPermissoes(codigo);
	const res = await relatorio();
	expect(res.statusCode).not.toBe(403);
});

test('sem nenhuma das duas responde 403 com os dois caminhos', async () => {
	comPermissoes('445.01', '704.01');
	const res = await relatorio();
	expect(res.statusCode).toBe(403);
	expect(res.corpo.permissao).toBe('445.05');
	expect(res.corpo.message).toContain('Aba Imobiliária &gt; Cadastros &gt; 445 - Box/Imóvel &gt; Marcar Relatórios (445.05)');
	expect(res.corpo.message).toContain('Aba Shopping &gt; Cadastros &gt; 704 - Box/Imóvel &gt; Marcar Relatórios (704.05)');
});
