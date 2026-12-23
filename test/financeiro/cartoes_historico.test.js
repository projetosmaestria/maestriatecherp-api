/*
 * Histórico dos cartões: lançamento de Cartões recebidos (GET /cartoes_recebidos/:codigo/historico) e pagamento e lote
 * da XKEY Conciliação (GET /conciliacao_cartao/historico e /conciliacoes/:id/historico). Sem banco.
 * Rodar: npx jest test/financeiro/cartoes_historico
 */
const mockConsulta = jest.fn();
jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockConsulta(...a) }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v, ehSupervisor: () => true }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), logDesktop: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', chave: () => 'dp', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../services/financeiro/contas_acesso', () => ({ condicaoCompleta: jest.fn(async () => '') }));
jest.mock('../../controllers/geral/log_alteracao', () => ({ historicoAgrupado: jest.fn(async (req, res) => res.json({ total: 0, data: [] })) }));
jest.mock('../../services/financeiro/baixa/banco', () => ({ ErroBaixa: class extends Error {}, consultar: jest.fn(), moeda: String, dataBr: String, PRI: () => 'dp_principal' }));
jest.mock('../../services/financeiro/cartoes_recebidos', () => ({ ler: jest.fn(), rastroXkey: jest.fn(), catalogo: {} }));
jest.mock('../../services/financeiro/conciliadora/ajustes', () => ({}));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn() }));
jest.mock('../../services/financeiro/conciliadora/baixa', () => ({ ErroBaixa: class extends Error {}, lotesDoPagamento: jest.fn() }));

const helper = require('../../utils/helper.util');
const log = require('../../controllers/geral/log_alteracao');
const servico = require('../../services/financeiro/cartoes_recebidos');
const baixa = require('../../services/financeiro/conciliadora/baixa');
const cartoes = require('../../controllers/financeiro/cartoes_recebidos');
const xkey = require('../../controllers/financeiro/conciliacao_cartao');

const chamar = async (fn, req) => {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(x) { this.corpo = x; return this; } };
	await fn({ params: {}, query: {}, userId: 9, supervisor: 'S', ...req }, res);
	return res;
};
beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	mockConsulta.mockImplementation(async (sql) => (/FROM dp_principal\.empresas/.test(sql) ? [{ codigo: 1, conciliadora: 1, cartoes: 1 }]
		: /conciliacao_conciliadora WHERE ID/.test(sql) ? [{ id: 7, empresa: 1, status: 'PROCESSADO' }] : []));
});

test('cartão recebido: junta o lançamento, os vínculos pelo pagamento exato e os lotes', async () => {
	servico.ler.mockResolvedValue({ codigo: 50 });
	servico.rastroXkey.mockResolvedValue({ vinculos: [3], pagamentos: ['914.00'], lotes: [7] });
	await chamar(cartoes.historico, { params: { codigo: '50' } });
	const partes = log.historicoAgrupado.mock.calls[0][2];
	expect(partes[0]).toMatchObject({ tabela: 'cartao_mvtos', ids: [50] });
	expect(partes[1]).toMatchObject({ ids: [3], resumos: ['(pagamento 914.00)'] });
	expect(partes[2]).toMatchObject({ tabela: 'conciliacao_conciliadora', ids: [7] });
});
test('cartão recebido de conta não liberada: 404; sem 158.01 e 159.01: 403', async () => {
	servico.ler.mockResolvedValue(null);
	expect((await chamar(cartoes.historico, { params: { codigo: '50' } })).statusCode).toBe(404);
	helper.verificarPermissao.mockResolvedValue(false);
	expect((await chamar(cartoes.historico, { params: { codigo: '50' } })).statusCode).toBe(403);
	expect(log.historicoAgrupado).not.toHaveBeenCalled();
});
test('pagamento com lote na empresa: vínculo e lotes', async () => {
	baixa.lotesDoPagamento.mockResolvedValue([7, 9]);
	await chamar(xkey.historico, { query: { empresa: '1', id: '914.00' } });
	expect(log.historicoAgrupado.mock.calls[0][2]).toEqual([
		expect.objectContaining({ tabela: 'conciliacao_manual_conciliadora', resumos: ['(pagamento 914.00)'] }),
		expect.objectContaining({ tabela: 'conciliacao_conciliadora', ids: [7, 9] }),
	]);
});
test('pagamento fora da prévia e sem lote: 409; empresa não liberada: 403; sem id: 422', async () => {
	baixa.lotesDoPagamento.mockResolvedValue([]);
	expect((await chamar(xkey.historico, { query: { empresa: '1', id: 'x' } })).statusCode).toBe(409);
	expect((await chamar(xkey.historico, { query: { empresa: '2', id: 'x' } })).statusCode).toBe(403);
	expect((await chamar(xkey.historico, { query: { empresa: '1' } })).statusCode).toBe(422);
	expect(log.historicoAgrupado).not.toHaveBeenCalled();
});
test('lote: só o histórico dele', async () => {
	await chamar(xkey.historicoConciliacao, { params: { id: '7' } });
	expect(log.historicoAgrupado.mock.calls[0][2]).toEqual([expect.objectContaining({ ids: [7] })]);
});
