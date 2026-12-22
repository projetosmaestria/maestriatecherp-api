/*
 * Painel da CBS — parte HTTP com o serviço simulado: 403 com o caminho da permissão 1064.01, a permissão de cada
 * bloco repassada ao serviço e o 409 sem o script.
 * Rodar: npx jest test/fiscal/painel_cbs_controller
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../services/fiscal/painel_cbs', () => ({ consulta: { montar: jest.fn() } }));
const helper = require('../../utils/helper.util');
const painel = require('../../services/fiscal/painel_cbs');
const ctrl = require('../../controllers/fiscal/painel_cbs');

const chamar = async (req = {}) => {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	await ctrl.index({ userId: 9, query: {}, params: {}, ...req }, res);
	return res;
};
const libera = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => codigos.includes(c));
beforeEach(() => { jest.clearAllMocks(); });

test('sem 1064.01: 403 com o caminho e sem montar o painel', async () => {
	libera('1052.01');
	const r = await chamar();
	expect(r.statusCode).toBe(403);
	expect(r.corpo).toMatchObject({ permissao: '1064.01', message: expect.stringContaining('1064 - Painel da CBS &gt; Marcar Consultar (1064.01)') });
	expect(painel.consulta.montar).not.toHaveBeenCalled();
});

test('com 1064.01: devolve { data } e repassa a permissão de cada tela de origem', async () => {
	libera('1064.01', '1060.01');
	painel.consulta.montar.mockImplementation(async ({ pode }) => ({ resumo: { criticos: 0, atencao: 0, em_dia: 1 }, pode: [await pode('1060.01'), await pode('1052.01'), await pode('1060.01')] }));
	const r = await chamar();
	expect(r.statusCode).toBe(200);
	expect(r.corpo.data).toMatchObject({ resumo: { em_dia: 1 }, pode: [true, false, true] });
	expect(painel.consulta.montar.mock.calls[0][0].req.userId).toBe(9);
	// a mesma permissão é conferida uma vez por requisição
	expect(helper.verificarPermissao.mock.calls.filter((c) => c[0] === '1060.01')).toHaveLength(1);
});

test('sem o script do painel: 409 com o aviso', async () => {
	libera('1064.01');
	painel.consulta.montar.mockRejectedValue(Object.assign(new Error('O banco desta empresa ainda não recebeu a atualização do painel da CBS (script_painel_cbs).'), { status: 409, semScript: true }));
	const r = await chamar();
	expect(r.statusCode).toBe(409);
	expect(r.corpo).toMatchObject({ sem_script: true, message: expect.stringContaining('script_painel_cbs') });
});

test('erro inesperado: 500 sem detalhes', async () => {
	libera('1064.01');
	jest.spyOn(console, 'error').mockImplementation(() => {});
	painel.consulta.montar.mockRejectedValue(new Error('falhou o banco'));
	const r = await chamar();
	expect(r.statusCode).toBe(500);
	expect(r.corpo.message).toBe('Não foi possível carregar o painel da CBS.');
});
