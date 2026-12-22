/*
 * DARF da CBS — parte HTTP com os serviços simulados: 403 com o caminho da permissão (gerar e ver por tipo), auditoria
 * do pedido, 409 com os DARFs em aberto e a lista só dos tipos que o usuário pode ver.
 * Rodar: npx jest test/fiscal/darf_cbs_controller
 */
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/fiscal/darf_cbs', () => {
	class ErroDarf extends Error { constructor(status, m, extra = {}) { super(m); this.status = status; Object.assign(this, extra); } }
	return {
		estrutura: { ErroDarf },
		regras: jest.requireActual('../../services/fiscal/darf_cbs/regras'),
		consulta: { previaContribuinte: jest.fn(async () => ({})), previaAdquirente: jest.fn(async () => ({})), listar: jest.fn(async () => ({ total: 0 })), detalhe: jest.fn(async () => ({ id: 5 })), linha: jest.fn(async () => ({})), pdf: jest.fn() },
		receita: { pedir: jest.fn(async () => ({ id: 5, segundos: 3 })), verificar: jest.fn(async () => ({ situacao: 'GERADO' })) },
		ErroDarf,
	};
});
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const darf = require('../../services/fiscal/darf_cbs');
const ctrl = require('../../controllers/fiscal/darf_cbs');

const chamar = async (rotina, req = {}) => {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; }, setHeader() {}, send(c) { this.corpo = c; return this; } };
	await ctrl[rotina]({ userId: 9, query: {}, params: {}, body: {}, ...req }, res);
	return res;
};
const libera = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => codigos.includes(c));
beforeEach(() => { jest.clearAllMocks(); libera('1060.01', '1060.05', '1052.01', '1052.07'); });

test.each([
	['previaPeriodo', {}, '1060.05', '1060 - Débitos de CBS'],
	['previaNotas', {}, '1052.07', '1052 - Créditos de CBS/IBS'],
	['create', { body: { tipo: 'CONTRIBUINTE' } }, '1060.05', '1060 - Débitos de CBS'],
	['create', { body: { tipo: 'ADQUIRENTE' } }, '1052.07', '1052 - Créditos de CBS/IBS'],
])('%s sem a permissão: 403 com o caminho (%#)', async (rotina, req, codigo, caminho) => {
	libera();
	const r = await chamar(rotina, req);
	expect(r.statusCode).toBe(403);
	expect(r.corpo).toMatchObject({ permissao: codigo, message: expect.stringContaining(caminho) });
	expect(darf.receita.pedir).not.toHaveBeenCalled();
});

test('quem só gera o DARF das notas não gera o do período', async () => {
	libera('1052.07');
	expect((await chamar('create', { body: { tipo: 'CONTRIBUINTE' } })).corpo.permissao).toBe('1060.05');
	expect((await chamar('create', { body: { tipo: 'ADQUIRENTE', ids: [1] } })).statusCode).toBe(201);
});

test('pedido registra a auditoria', async () => {
	const r = await chamar('create', { body: { tipo: 'CONTRIBUINTE', base: '11222333', periodo: '2026-12', opcao: 'PAGAMENTO_PARCIAL', valor: 50, conferido: true, filial: 1 } });
	expect(r.statusCode).toBe(201);
	expect(r.corpo).toMatchObject({ id: 5, segundos: 3 });
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
		tabela: 'cbs_darf', registroId: 5, acao: 'I', depois: expect.objectContaining({ tipo: 'Saldo do período', opcao: 'Parcial', valor: 50, conferido: 'Sim', criar_titulo: 'Sim' }),
	}));
});

test('DARF em aberto: 409 com a lista e sem auditoria', async () => {
	darf.receita.pedir.mockRejectedValueOnce(new darf.ErroDarf(409, 'Já existe um DARF em aberto para este período.', { abertos: [{ id: 3 }] }));
	const r = await chamar('create', { body: { tipo: 'CONTRIBUINTE' } });
	expect(r.statusCode).toBe(409);
	expect(r.corpo).toEqual({ message: 'Já existe um DARF em aberto para este período.', erros: ['Já existe um DARF em aberto para este período.'], abertos: [{ id: 3 }] });
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('lista só os tipos que o usuário pode ver', async () => {
	libera('1052.01');
	await chamar('index');
	expect(darf.consulta.listar).toHaveBeenCalledWith(expect.anything(), {}, ['ADQUIRENTE']);
	const r = await chamar('index', { query: { tipo: 'CONTRIBUINTE' } });
	expect(r.corpo.permissao).toBe('1060.01');
});

test('sem ver nenhum tipo: 403', async () => {
	libera();
	expect((await chamar('verificar', { params: { id: 5 } })).statusCode).toBe(403);
	expect(darf.receita.verificar).not.toHaveBeenCalled();
});

test('verificar devolve a situação e o DARF', async () => {
	const r = await chamar('verificar', { params: { id: 5 } });
	expect(darf.consulta.linha).toHaveBeenCalledWith(expect.anything(), 5, ['CONTRIBUINTE', 'ADQUIRENTE']);
	expect(r.corpo).toEqual({ situacao: 'GERADO', darf: { id: 5 } });
});
