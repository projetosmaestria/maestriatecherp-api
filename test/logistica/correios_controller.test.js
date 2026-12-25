/* Etiqueta dos Correios: permissão 433.20, nota visível, limite do lote e respostas (controllers/logistica/correios.js). */
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ visivel: jest.fn(async () => true), visiveis: jest.fn(async (req, l) => l.filter((c) => c < 100)) }));
jest.mock('../../services/logistica/correios', () => {
	class ErroEtiqueta extends Error { constructor(status, m, extra = {}) { super(m); this.status = status; this.extra = extra; } }
	return { ErroEtiqueta, MAX_LOTE: 50, abrir: jest.fn(async () => ({ ok: 1 })), gerar: jest.fn(), cobrar: jest.fn(), imprimir: jest.fn(async () => ({ arquivo: Buffer.from('%PDF-'), nome: 'e.pdf' })), declaracao: jest.fn(async () => '<p>x</p>'), imprimirLote: jest.fn(async () => ({ arquivo: Buffer.from('abc'), falhas: [] })) };
});
const helper = require('../../utils/helper.util');
const acoes = require('../../controllers/financeiro/faturamento_acoes');
const servico = require('../../services/logistica/correios');
const controller = require('../../controllers/logistica/correios');

async function chamar(metodo, { id = 10, body = {} } = {}) {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; }, set(c) { this.cabecalhos = c; return this; }, send(c) { this.corpo = c; return this; } };
	await controller[metodo]({ params: { id }, body, userId: 1, headers: {} }, res);
	return res;
}
beforeEach(() => { jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => {}); });

test.each(['abrir', 'gerar', 'cobrar', 'pdf', 'declaracao', 'lote'])('%s: 403 sem a 433.20', async (m) => {
	helper.verificarPermissao.mockResolvedValueOnce(false);
	const r = await chamar(m, { body: { notas: [1] } });
	expect(r.statusCode).toBe(403); expect(r.corpo.message).toContain('433.20');
	expect(helper.verificarPermissao).toHaveBeenCalledWith('433.20', 1);
	for (const f of ['abrir', 'gerar', 'cobrar', 'imprimir', 'declaracao', 'imprimirLote']) expect(servico[f]).not.toHaveBeenCalled();
});
test.each(['abrir', 'gerar', 'cobrar', 'pdf', 'declaracao'])('%s: 404 para nota que o usuário não vê', async (m) => {
	acoes.visivel.mockResolvedValueOnce(false);
	expect((await chamar(m)).statusCode).toBe(404);
});
test('gerar: 201 criada, 200 existente, erros da regra e erro inesperado sem detalhe interno', async () => {
	servico.gerar.mockResolvedValueOnce({ criada: true, etiqueta: { codigo: 'X' } }).mockResolvedValueOnce({ criada: false, etiqueta: { codigo: 'X' } })
		.mockRejectedValueOnce(new servico.ErroEtiqueta(422, 'Falta', { erros: ['peso'] })).mockRejectedValueOnce(new Error('ER_SENHA'));
	expect((await chamar('gerar', { body: { nova: 'true' } })).statusCode).toBe(201);
	expect(servico.gerar.mock.calls[0][1].nova).toBe(false);
	expect((await chamar('gerar')).statusCode).toBe(200);
	expect((await chamar('gerar')).corpo).toEqual({ message: 'Falta', erros: ['peso'] });
	const r = await chamar('gerar');
	expect(r.statusCode).toBe(500); expect(r.corpo.message).not.toContain('ER_SENHA');
});
test('lote: vazio, acima de 50, notas não liberadas ficam de fora', async () => {
	expect((await chamar('lote')).statusCode).toBe(422);
	expect((await chamar('lote', { body: { notas: Array.from({ length: 51 }, (_, i) => i + 1) } })).statusCode).toBe(422);
	const r = await chamar('lote', { body: { notas: [1, 1, 200] } });
	expect(servico.imprimirLote).toHaveBeenCalledWith([1]);
	expect(r.corpo).toMatchObject({ impressas: 1, falhas: [{ codigo: 200 }], pdf: Buffer.from('abc').toString('base64') });
});
