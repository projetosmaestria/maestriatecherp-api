/*
 * Open Finance: PENDENTE_VALIDACAO com openFinanceErrorMessage na conta da TecnoSpeed é falha da conexão ("Falha na
 * conexão open finance informada pela Pluggy", "A conta open finance vinculada é diferente da conta cadastrada"), não
 * espera do banco: a conta ficava dias como "pendente de validação pelo banco" (Xkey Chamados, 22/12/2026). Na recusa do
 * protocolo, uma consulta da conta lê o motivo; com motivo, a situação vira FALHA (refazer a conexão).
 * Sem banco e sem rede (dependências e fetch simulados). Rodar: npx jest test/financeiro/open_finance_falha_conexao
 * Só leitura do provedor pela rotina automática: não há rota nem gravação nova (sem teste de permissão).
 */

const resposta = (status, corpo) => ({ ok: status >= 200 && status < 300, status, statusText: '', headers: { get: () => null }, text: async () => JSON.stringify(corpo) });

describe('open_finance_service.gerarProtocoloExtrato: pendência com falha na conexão', () => {
	jest.resetModules();
	const config = { OPEN_FINANCE_URL: 'https://tec', OPEN_FINANCE_CNPJSH: '11222333000181', OPEN_FINANCE_TOKENSH: 'tk' };
	jest.doMock('../../utils/banco_empresa', () => ({
		config: jest.fn((k) => config[k] || ''), porEmpresa: (f) => { const v = f(); return () => v; }, multiEmpresa: () => false, banco: () => 'x_xlog',
	}));
	jest.doMock('../../services/financeiro/baixa/banco', () => ({}));
	jest.doMock('../../utils/notificacao', () => ({}));
	jest.doMock('../../services/financeiro/conciliacao/extrato', () => ({}));
	jest.doMock('../../services/financeiro/conciliacao/sugestao', () => ({}));
	jest.doMock('../../services/financeiro/conciliacao/saldos', () => ({}));
	jest.doMock('../../services/financeiro/open_finance_empresas', () => ({ listar: () => [], marcarEmpresaAtual: jest.fn() }));
	jest.doMock('../../services/financeiro/open_finance_limites', () => ({
		ultimoProtocolo: () => null, pausa: () => null, registrarFalha: jest.fn(), registrarProtocolo: jest.fn(), situacaoSincronizacao: jest.fn(),
	}));
	jest.doMock('../../databases/fachada', () => ({ aoAbrirEmpresa: jest.fn() }));
	const openFinance = require('../../services/financeiro/open_finance_service');

	const RECUSA = { code: 422, message: 'Unprocessable Entity', errors: [{ message: 'Openfinance na função BANK não disponível. Status atual: PENDENTE_VALIDACAO', internalCode: 40056 }] };
	let conta;
	let chamadas;
	beforeEach(() => {
		chamadas = [];
		conta = { accountHash: 'r3Y8WBuxgy', statusOpenfinance: 'PENDENTE_VALIDACAO', openfinanceId: '6b5d',
			openFinanceErrorMessage: 'Falha na conexão open finance informada pela Pluggy. Conclua a conexão com a instituição ou revogue o conector e tente novamente.' };
		global.fetch = jest.fn(async (url, op) => {
			chamadas.push(`${op.method} ${url.replace('https://tec', '')}`);
			expect(op.headers.payercpfcnpj).toBe('22378147000152');
			if (op.method === 'POST' && url.endsWith('/statement/openfinance')) return resposta(422, RECUSA);
			if (op.method === 'GET' && url.endsWith('/account/r3Y8WBuxgy')) return resposta(200, conta);
			return resposta(404, {});
		});
	});

	test('com o motivo na conta: situação FALHA, motivo na mensagem e uma consulta só', async () => {
		const r = await openFinance.gerarProtocoloExtrato('r3Y8WBuxgy', '22.378.147/0001-52', '2026-12-01', '2026-12-22');
		expect(r).toMatchObject({ ok: false, status: 409, situacaoBanco: 'FALHA', motivoFalha: conta.openFinanceErrorMessage });
		expect(r.mensagem).toMatch(/falhou na TecnoSpeed \(Falha na conexão open finance informada pela Pluggy/);
		expect(r.mensagem).toMatch(/refazer a conexão/);
		expect(chamadas).toEqual(['POST /statement/openfinance', 'GET /account/r3Y8WBuxgy']);
	});

	test('conta autorizada diferente da cadastrada: o motivo da TecnoSpeed vem na mensagem', async () => {
		conta.openFinanceErrorMessage = 'A conta open finance vinculada é diferente da conta cadastrada na API! Vinculada - 767048457. Cadastrada: 3854939507.';
		const r = await openFinance.gerarProtocoloExtrato('r3Y8WBuxgy', '22378147000152');
		expect(r.situacaoBanco).toBe('FALHA');
		expect(r.mensagem).toMatch(/Vinculada - 767048457/);
	});

	test('sem motivo na conta: continua pendente de validação (espera do banco)', async () => {
		delete conta.openFinanceErrorMessage;
		const r = await openFinance.gerarProtocoloExtrato('r3Y8WBuxgy', '22378147000152');
		expect(r).toMatchObject({ ok: false, status: 409, situacaoBanco: 'PENDENTE_VALIDACAO' });
		expect(r.motivoFalha).toBeUndefined();
		expect(r.mensagem).toMatch(/ainda não liberou/);
	});

	test('consulta da conta recusada: fica a situação da recusa do protocolo, sem lançar erro', async () => {
		global.fetch.mockImplementation(async (url, op) => {
			chamadas.push(`${op.method} ${url.replace('https://tec', '')}`);
			return op.method === 'POST' ? resposta(422, RECUSA) : resposta(500, { message: 'erro' });
		});
		const r = await openFinance.gerarProtocoloExtrato('r3Y8WBuxgy', '22378147000152');
		expect(r.situacaoBanco).toBe('PENDENTE_VALIDACAO');
	});
});
