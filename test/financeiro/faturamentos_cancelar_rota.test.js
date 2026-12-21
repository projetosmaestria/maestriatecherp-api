/*
 * Gerenciador de faturamentos: GET/POST /faturamentos/:id/cancelar (decisão C1/C3 de 20/12/2026,
 * docs/ordem_faturamento/03_recebimentos_cancelar.md). O serviço de cancelamento é falso (tem teste próprio); confere
 * a permissão 033.03 (403 com o caminho), a nota visível ao usuário (404) e as respostas.
 * Rodar: npx jest test/financeiro/faturamentos_cancelar_rota
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarCodificarPk: (v) => `pk${v}`,
	verificarDecodificarPk: (v) => String(v).replace(/^pk/, ''),
}));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ visiveis: jest.fn(async (req, ids) => ids.filter((i) => i !== 999)) }));
jest.mock('../../services/financeiro/faturamento_cancelamento', () => {
	class ErroCancelamento extends Error {
		constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
	}
	return { ErroCancelamento, analisar: jest.fn(), cancelar: jest.fn() };
});

const controller = require('../../controllers/financeiro/faturamentos');
const helper = require('../../utils/helper.util');
const cancelamento = require('../../services/financeiro/faturamento_cancelamento');

const res = () => { const r = { statusCode: 200 }; r.status = jest.fn((s) => { r.statusCode = s; return r; }); r.json = jest.fn((b) => { r.body = b; return r; }); return r; };
const req = (id, body = {}) => ({ userId: 5, params: { id }, body });

beforeEach(() => { jest.clearAllMocks(); helper.verificarPermissao.mockImplementation(async () => true); });

test('403 sem 033.03, com o caminho do Gerenciador', async () => {
	helper.verificarPermissao.mockImplementation(async (c) => c !== '033.03');
	for (const rota of ['previaCancelar', 'cancelar']) {
		const r = res();
		await controller[rota](req('pk501', { justificativa: 'Nota emitida com o valor errado' }), r);
		expect(r.statusCode).toBe(403);
		expect(r.body.message).toMatch(/033 - Gerenciador de faturamentos &gt; Marcar Cancelar \(Saída\) \(033\.03\)/);
	}
	expect(cancelamento.cancelar).not.toHaveBeenCalled();
});

test('404 para nota não visível ao usuário', async () => {
	const r = res();
	await controller.cancelar(req('pk999', { justificativa: 'Nota emitida com o valor errado' }), r);
	expect(r.statusCode).toBe(404);
});

test('prévia e cancelamento: respostas do serviço; 409 com os motivos', async () => {
	cancelamento.analisar.mockResolvedValue({ resumo: { codigo: 501, documento: 'NF-000000015' }, ignorada: false, pode: true, orgao: { acao: 'sysnf' }, motivos: [] });
	let r = res();
	await controller.previaCancelar(req('pk501'), r);
	expect(r.body).toMatchObject({ codigo: 501, cancela: true, orgao: 'sysnf', justificativa: { minimo: 15 } });

	cancelamento.cancelar.mockResolvedValue({ codigo: 501, documento: 'NF-000000015', situacao: 'cancelada', orgao: null, avisos: [] });
	r = res();
	await controller.cancelar(req('pk501', { justificativa: 'Nota emitida com o valor errado' }), r);
	expect(r.statusCode).toBe(200);
	expect(r.body.message).toBe('Faturamento NF-000000015 cancelado.');
	expect(cancelamento.cancelar).toHaveBeenCalledWith(501, expect.objectContaining({ justificativa: 'Nota emitida com o valor errado' }));

	cancelamento.cancelar.mockRejectedValue(new cancelamento.ErroCancelamento(409, 'não pode', { motivos: ['comissão já paga'] }));
	r = res();
	await controller.cancelar(req('pk501', { justificativa: 'Nota emitida com o valor errado' }), r);
	expect(r.statusCode).toBe(409);
	expect(r.body.motivos).toEqual(['comissão já paga']);
});
