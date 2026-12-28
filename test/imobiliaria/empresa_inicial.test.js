/*
 * Empresa que já vem escolhida nos cadastros da Imobiliária (services/imobiliaria/empresa_inicial.js).
 * Rodar: npx jest test/imobiliaria/empresa_inicial
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn() }));

const principal = require('../../databases/sq_principal');
const parametros = require('../../utils/parametros_cliente');
const { empresaInicial } = require('../../services/imobiliaria/empresa_inicial');

const preparar = (exigir, filial) => {
	principal.query.mockResolvedValue([{ e: exigir }]);
	parametros.empresaDoLogin.mockResolvedValue(filial ? { filial } : null);
};
const DUAS = [{ filial: 1 }, { filial: 2 }];

test('com "Exigir a empresa", a empresa do login, se liberada ao usuário', async () => {
	preparar('S', 2);
	expect(await empresaInicial(DUAS)).toEqual({ exigir_empresa: 'S', filial_inicial: 2 });
	preparar('S', 3);
	expect(await empresaInicial(DUAS)).toEqual({ exigir_empresa: 'S', filial_inicial: 0 });
});

test('sem o parâmetro só sugere quando há uma empresa', async () => {
	preparar('N', 2);
	expect(await empresaInicial(DUAS)).toEqual({ exigir_empresa: 'N', filial_inicial: 0 });
	expect(await empresaInicial([{ filial: 2 }])).toEqual({ exigir_empresa: 'N', filial_inicial: 2 });
	expect(await empresaInicial([])).toEqual({ exigir_empresa: 'N', filial_inicial: 0 });
});

test('falha ao ler o parâmetro ou a empresa do login não impede a tela', async () => {
	principal.query.mockRejectedValue(new Error('x'));
	parametros.empresaDoLogin.mockRejectedValue(new Error('x'));
	expect(await empresaInicial(DUAS)).toEqual({ exigir_empresa: 'N', filial_inicial: 0 });
});
