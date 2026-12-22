/*
 * Débitos de CBS — parte HTTP com os serviços simulados: 403 com o caminho da permissão, auditoria da justificativa,
 * busca de outra empresa → 404 e alertas depois da busca concluída.
 * Rodar: npx jest test/fiscal/debito_cbs_controller
 */
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/fiscal/debito_cbs', () => {
	class ErroDebito extends Error { constructor(status, m) { super(m); this.status = status; } }
	return {
		estrutura: { ErroDebito, exigir: jest.fn(async () => ({})) },
		catalogo: { colunas: () => ({}), campos: () => ({}), opcoes: () => ({}), ATALHOS: [] },
		consulta: { justificar: jest.fn(), listar: jest.fn(async () => ({})), detalhe: jest.fn(), xml: jest.fn(), empresas: jest.fn(async () => []), periodo: () => ({ de: '2026-12-01', ate: '2026-12-31' }) },
		sincronizacao: { sincronizar: jest.fn(async () => ({})) },
		receita: { pertence: jest.fn(), verificar: jest.fn(), solicitar: jest.fn(async () => ({ id: 1 })), estado: jest.fn(async () => []), historico: jest.fn(async () => []) },
		avisos: { alertasDaBusca: jest.fn(async () => 0) },
	};
});
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const debitos = require('../../services/fiscal/debito_cbs');
const ctrl = require('../../controllers/fiscal/debito_cbs');

const chamar = async (rotina, req = {}) => {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	await ctrl[rotina]({ userId: 9, query: {}, params: {}, body: {}, ...req }, res);
	return res;
};
beforeEach(() => { jest.clearAllMocks(); helper.verificarPermissao.mockResolvedValue(true); });

test.each([['index', '1060.01'], ['read', '1060.01'], ['estado', '1060.01'], ['buscas', '1060.01'], ['sincronizar', '1060.01'], ['verificar', '1060.01'], ['buscar', '1060.02'],
	['justificar', '1060.03'], ['xml', '1060.01']])('%s exige %s', async (rotina, codigo) => {
	helper.verificarPermissao.mockResolvedValue(false);
	const r = await chamar(rotina);
	expect(r.statusCode).toBe(403);
	expect(r.corpo).toMatchObject({ permissao: codigo, message: expect.stringContaining('1060 - Débitos de CBS') });
});

test('justificar registra cada documento na auditoria', async () => {
	debitos.consulta.justificar.mockResolvedValue({ motivo: 'Nota substituída', ignorados: 1, mudam: [{ id: 3, modelo_rotulo: 'NF-e', numero: '10', destinatario: 'Cliente', justificado: false, justificativa: '', situacao_rotulo: 'Valor diferente' }] });
	const r = await chamar('justificar', { body: { ids: [3, 4], justificar: true, justificativa: 'Nota substituída' } });
	expect(r.corpo).toMatchObject({ alterados: 1, message: '1 documento justificado. 1 sem divergência ficou de fora.' });
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
		tabela: 'debito_cbs_documento', registroId: 3, antes: { justificado: 'Não', justificativa: '', situacao: '' }, depois: { justificado: 'Sim', justificativa: 'Nota substituída', situacao: 'Valor diferente' },
	}));
});

test('busca de empresa não liberada: 404', async () => {
	debitos.receita.pertence.mockResolvedValue(false);
	expect((await chamar('verificar', { params: { id: 5 } })).statusCode).toBe(404);
	expect(debitos.receita.verificar).not.toHaveBeenCalled();
});

test('busca concluída pela tela manda os alertas e não devolve os ids', async () => {
	debitos.receita.pertence.mockResolvedValue(true);
	debitos.receita.verificar.mockResolvedValue({ situacao: 'CONCLUIDA', documentos: 2, ids: [1, 2], base: '11222333' });
	const r = await chamar('verificar', { params: { id: 5 } });
	expect(debitos.avisos.alertasDaBusca).toHaveBeenCalledWith('11222333', [1, 2], 5);
	expect(r.corpo).toEqual({ situacao: 'CONCLUIDA', documentos: 2, base: '11222333' });
});

test('período invertido: 422', async () => {
	debitos.consulta.periodo = () => ({ de: '2026-12-31', ate: '2026-12-01' });
	expect((await chamar('sincronizar', { body: {} })).statusCode).toBe(422);
});

test('XML: arquivo com o nome e 404 quando não há', async () => {
	debitos.consulta.xml.mockResolvedValueOnce({ nome: 'nf-e-123.xml', xml: '<nfeProc/>' });
	const cabecalhos = {};
	const res = { statusCode: 200, set(k, v) { cabecalhos[k] = v; return this; }, send(c) { this.corpo = c; return this; }, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	await ctrl.xml({ userId: 9, params: { id: 3 } }, res);
	expect(res.corpo).toBe('<nfeProc/>');
	expect(cabecalhos['Content-Disposition']).toBe('attachment; filename="nf-e-123.xml"');
	debitos.consulta.xml.mockRejectedValueOnce(new debitos.estrutura.ErroDebito(404, 'Este documento só existe na Receita: não há XML no MaestriaTech.'));
	expect((await chamar('xml', { params: { id: 4 } })).statusCode).toBe(404);
});
