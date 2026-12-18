/*
 * Parâmetros do sistema > Compras: avaliação de fornecedores: "Usar a avaliação de fornecedores" só liga com o
 * "Início do cálculo" (controllers/parametro/parametros_sistema.js). Sem a data, a coleta e o cálculo não fazem nada e a
 * listagem ficava vazia sem aviso (base dp, 24/11/2026). Sem banco.
 * Rodar: npx jest test/compra/avaliacao_fornecedor_parametros_inicio.test.js
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({
	sistema: jest.fn(async () => ({})), colunasExistentes: jest.fn(async (t, lista) => lista), empresaDoLogin: jest.fn(async () => null),
}));
jest.mock('../../utils/parametros_web', () => ({
	ehWeb: (def) => !!def && def.tabela === 'parametros_web', ler: jest.fn(async () => ({})), existe: jest.fn(async () => true), gravar: jest.fn(async () => {}),
}));

const parametrosWeb = require('../../utils/parametros_web');
const parametrosSistema = require('../../controllers/parametro/parametros_sistema');

function pedir(fn, req) {
	return new Promise((resolve) => {
		const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(corpo) { resolve({ status: this.statusCode, corpo }); return this; } };
		fn({ userId: 1, supervisor: 'S', headers: {}, body: {}, params: {}, ...req }, res);
	});
}

describe('Parâmetros do sistema > avaliação de fornecedores: início do cálculo', () => {
	beforeEach(() => {
		jest.clearAllMocks();
		parametrosWeb.ler.mockResolvedValue({});
	});

	test('ligar sem a data de início: 422 e nada gravado', async () => {
		const r = await pedir(parametrosSistema.gravarSistema, { body: { avaliacao_fornecedor_ativa: 'S', avaliacao_fornecedor_inicio: '' } });
		expect(r.status).toBe(422);
		expect(r.corpo.erros.join()).toMatch(/Início do cálculo/);
		expect(parametrosWeb.gravar).not.toHaveBeenCalled();
	});

	test('ligar com a data de início: grava', async () => {
		const r = await pedir(parametrosSistema.gravarSistema, { body: { avaliacao_fornecedor_ativa: 'S', avaliacao_fornecedor_inicio: '2026-01-01' } });
		expect(r.status).toBe(200);
		expect(parametrosWeb.gravar).toHaveBeenCalledWith(expect.objectContaining({ avaliacao_fornecedor_ativa: 'S', avaliacao_fornecedor_inicio: '2026-01-01' }), 1);
	});

	test('apagar a data com a avaliação já ligada: 422', async () => {
		parametrosWeb.ler.mockResolvedValue({ avaliacao_fornecedor_ativa: 'S', avaliacao_fornecedor_inicio: '2026-01-01' });
		const r = await pedir(parametrosSistema.gravarSistema, { body: { avaliacao_fornecedor_inicio: '' } });
		expect(r.status).toBe(422);
		expect(parametrosWeb.gravar).not.toHaveBeenCalled();
	});

	test('ligar quando a data já está gravada: grava', async () => {
		parametrosWeb.ler.mockResolvedValue({ avaliacao_fornecedor_ativa: 'N', avaliacao_fornecedor_inicio: '2026-01-01' });
		const r = await pedir(parametrosSistema.gravarSistema, { body: { avaliacao_fornecedor_ativa: 'S' } });
		expect(r.status).toBe(200);
	});

	test('desligada sem a data: grava', async () => {
		const r = await pedir(parametrosSistema.gravarSistema, { body: { avaliacao_fornecedor_ativa: 'N', avaliacao_fornecedor_inicio: '' } });
		expect(r.status).toBe(200);
	});
});
