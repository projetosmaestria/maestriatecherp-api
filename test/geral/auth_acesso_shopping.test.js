/*
 * GET /auth/acesso: módulo Shopping liberado à empresa (o SAX Web só mostra o módulo com shopping = true).
 * Rodar: npx jest test/geral/auth_acesso_shopping
 */
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/permissoes', () => ({ findAll: jest.fn(async () => [{ operacoes: '704.01' }]) }));
jest.mock('../../utils/parametros_cliente', () => ({ livraria: jest.fn(async () => false) }));
jest.mock('../../utils/modulos_instalados', () => ({ licenciados: jest.fn(async () => []) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn() }));
jest.mock('../../services/geral/preferencias_usuario', () => ({ tamanhoFonte: jest.fn(async () => ({ tamanho: 'padrao' })) }));

const modulos = require('../../utils/modulos_cliente');
const auth = require('../../controllers/auth');

async function acesso() {
	const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
	await auth.acesso({ userId: 5, supervisor: 'N', restrito: false }, res);
	expect(res.status).not.toHaveBeenCalled();
	return res.json.mock.calls[0][0];
}

test.each([true, false])('informa o Shopping conforme a liberação da empresa (%s)', async (liberado) => {
	modulos.ativo.mockResolvedValue(liberado);
	expect(await acesso()).toMatchObject({ shopping: liberado, permissoes: ['704.01'], supervisor: 'N' });
	expect(modulos.ativo).toHaveBeenCalledWith('shopping');
});

test('falha ao conferir a liberação devolve null e não derruba as permissões', async () => {
	modulos.ativo.mockRejectedValue(new Error('banco fora do ar'));
	expect(await acesso()).toMatchObject({ shopping: null, permissoes: ['704.01'] });
});
