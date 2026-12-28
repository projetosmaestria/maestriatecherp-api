/*
 * Refazer a conexão do Open Finance (chamado 52525): conta com o consentimento em FALHA no banco (Sicoob da Chavenco,
 * "User requested input had expired", parada há 2 meses). Revoga no mesmo cadastro da TecnoSpeed (sem criar outro),
 * devolve o link novo, desliga o Open Finance da conta e registra na auditoria. Só o acesso restrito.
 * Sem banco e sem rede (modelos e fetch simulados). Rodar: npx jest test/financeiro/open_finance_reconexao
 */

const resposta = (status, corpo) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(corpo) });

describe('open_finance_reconexao.refazer', () => {
	jest.resetModules();
	jest.doMock('../../models/financeiro/contas_movimento', () => ({ findOne: jest.fn() }));
	jest.doMock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ cnpj: '03.794.026/0001-47' })) }));
	jest.doMock('../../utils/banco_empresa', () => ({ config: jest.fn(() => '') }));
	jest.doMock('../../services/financeiro/open_finance_service', () => ({
		urlBase: () => 'https://tec',
		cabecalhos: (p) => ({ payercpfcnpj: p, 'User-Agent': 'MaestriaTech/1.0' }),
		interpretarErroProvedor: () => ({ motivo: 'recusado' }),
	}));
	const contasMovimento = require('../../models/financeiro/contas_movimento');
	const bancoEmpresa = require('../../utils/banco_empresa');
	const reconexao = require('../../services/financeiro/open_finance_reconexao');

	let conta;
	let revogacao;
	let chamadas;
	beforeEach(() => {
		jest.clearAllMocks();
		bancoEmpresa.config.mockReturnValue('');
		contasMovimento.findOne.mockResolvedValue({ codigo: 7, filial: 1, openfinance_hash: 'lekd76nPTV' });
		conta = { accountHash: 'lekd76nPTV', statusOpenfinance: 'FALHA', openFinanceErrorMessage: 'User requested input had expired', openfinanceId: 'd216' };
		revogacao = () => resposta(200, { message: 'Conta revogada com sucesso.', openfinanceLink: 'https://tec/gui/novo' });
		chamadas = [];
		global.fetch = jest.fn(async (url, op) => {
			chamadas.push(`${op.method} ${url.replace('https://tec', '')}`);
			if (op.method === 'GET') return resposta(200, { accounts: conta });
			if (op.method === 'PUT' && url.endsWith('/openfinance/revoke')) {
				expect(JSON.parse(op.body)).toEqual({ revokeAndDisable: false });
				expect(op.headers.payercpfcnpj).toBe('03794026000147');
				return revogacao();
			}
			return resposta(404, {});
		});
	});

	test('conexão em FALHA: revoga no mesmo cadastro e devolve o link novo, sem cadastrar outra conta', async () => {
		const r = await reconexao.refazer(7);
		expect(r).toEqual({ accountHash: 'lekd76nPTV', openfinanceLink: 'https://tec/gui/novo', situacaoAnterior: 'FALHA', motivoAnterior: 'User requested input had expired' });
		expect(chamadas).toEqual(['GET /account/lekd76nPTV', 'PUT /account/lekd76nPTV/openfinance/revoke']);
	});

	test('conexão ATIVA: 409 e nada é revogado', async () => {
		conta.statusOpenfinance = 'ATIVO';
		await expect(reconexao.refazer(7)).rejects.toMatchObject({ status: 409 });
		expect(chamadas).toEqual(['GET /account/lekd76nPTV']);
	});

	test('já revogada pela TecnoSpeed e revogação recusada: usa o link vigente da consulta', async () => {
		conta = { accountHash: 'lekd76nPTV', statusOpenfinance: 'REVOGADO', openfinanceLink: 'https://tec/gui/vigente' };
		revogacao = () => resposta(422, { message: 'já revogada' });
		const r = await reconexao.refazer(7);
		expect(r.openfinanceLink).toBe('https://tec/gui/vigente');
		expect(chamadas).toHaveLength(3);
	});

	test('sem link por conexão ativa em outro cadastro: 409 com o motivo da TecnoSpeed', async () => {
		revogacao = () => resposta(200, { openfinanceLink: null, openfinanceLinkUnavailableReason: 'conexão ativa em outro cadastro.' });
		await expect(reconexao.refazer(7)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('conexão ativa em outro cadastro') });
	});

	test('conta sem cadastro no Open Finance ou Open Finance simulado: 409 sem chamar a TecnoSpeed', async () => {
		contasMovimento.findOne.mockResolvedValueOnce({ codigo: 7, filial: 1, openfinance_hash: '' });
		await expect(reconexao.refazer(7)).rejects.toMatchObject({ status: 409 });
		bancoEmpresa.config.mockReturnValue('S');
		await expect(reconexao.refazer(7)).rejects.toMatchObject({ status: 409 });
		expect(global.fetch).not.toHaveBeenCalled();
	});
});

describe('POST /contas_movimento/:id/open_finance/refazer e confirmar_open_finance', () => {
	jest.resetModules();
	jest.doMock('../../models/financeiro/contas_movimento', () => ({ findOne: jest.fn(), update: jest.fn(async () => [1]) }));
	jest.doMock('../../models/financeiro/mv_conta', () => ({}));
	jest.doMock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ cnpj: '03.794.026/0001-47' })) }));
	jest.doMock('../../models/financeiro/banco', () => ({}));
	jest.doMock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
	jest.doMock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
	jest.doMock('../../utils/banco_empresa', () => ({ multiEmpresa: () => false, porEmpresa: (f) => { const v = f(); return () => v; } }));
	jest.doMock('../../utils/filiais_usuario', () => ({}));
	jest.doMock('../../services/financeiro/contas_acesso', () => ({ visivel: jest.fn(async () => true), liberada: jest.fn(async () => true) }));
	jest.doMock('../../utils/filtro_avancado', () => ({ compilar: jest.fn(), sqlComValores: jest.fn(), ErroFiltro: class extends Error {} }));
	jest.doMock('../../utils/colunas_grid', () => ({}));
	jest.doMock('../../controllers/financeiro/contas_movimento_filtros', () => ({}));
	jest.doMock('../../utils/projuris_campo', () => ({ ROTULO: 'Projuris' }));
	jest.doMock('../../databases/sq_financeiro', () => ({}));
	jest.doMock('../../services/financeiro/saldo_contas', () => ({}));
	jest.doMock('../../services/financeiro/open_finance_service', () => ({
		cabecalhos: () => ({ 'User-Agent': 'MaestriaTech/1.0' }),
		urlBase: () => 'https://tec',
		interpretarErroProvedor: () => ({}),
	}));
	jest.doMock('../../services/financeiro/open_finance_reconexao', () => {
		class ErroReconexao extends Error { constructor(s, m) { super(m); this.status = s; } }
		return { refazer: jest.fn(), ErroReconexao };
	});

	const contasMovimento = require('../../models/financeiro/contas_movimento');
	const auditoria = require('../../utils/auditoria');
	const reconexao = require('../../services/financeiro/open_finance_reconexao');
	const controller = require('../../controllers/financeiro/contas_movimento');

	const conta = (extra = {}) => {
		const dados = { codigo: 7, filial: 1, nome: 'SICOOB', tipo_conta: 'B', open_finance: true, openfinance_id: 'd216', openfinance_hash: 'lekd76nPTV', ...extra };
		return { ...dados, get: () => ({ ...dados }), reload: jest.fn(async () => {}) };
	};
	const chamar = async (acao, req) => {
		const res = { statusCode: 200, corpo: null, status(c) { this.statusCode = c; return this; }, json(b) { this.corpo = b; return this; } };
		await controller[acao]({ params: { id: 7 }, body: {}, userId: 1, ...req }, res);
		return res;
	};
	beforeEach(() => {
		jest.clearAllMocks();
		contasMovimento.findOne.mockResolvedValue(conta());
		global.fetch = jest.fn(async () => resposta(404, {}));
	});

	test('sem o acesso restrito (mesmo supervisor): 403 e nada é revogado nem gravado', async () => {
		const res = await chamar('refazerOpenFinance', { supervisor: 'S', restrito: false });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('acesso restrito');
		expect(reconexao.refazer).not.toHaveBeenCalled();
		expect(contasMovimento.update).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('acesso restrito: desliga o Open Finance da conta, mantém o hash, registra na auditoria e devolve o link', async () => {
		reconexao.refazer.mockResolvedValueOnce({ accountHash: 'lekd76nPTV', openfinanceLink: 'https://tec/gui/novo', situacaoAnterior: 'FALHA', motivoAnterior: 'expirou' });
		const res = await chamar('refazerOpenFinance', { restrito: true });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ success: true, openfinanceLink: 'https://tec/gui/novo', accountHash: 'lekd76nPTV', situacaoAnterior: 'FALHA' });
		expect(contasMovimento.update).toHaveBeenCalledWith({ open_finance: false, openfinance_id: null }, { where: { codigo: 7 } });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ct_mvto', registroId: 7, acao: 'A' }));
	});

	test('recusa do serviço (conexão ativa): devolve o status dele e não grava', async () => {
		reconexao.refazer.mockRejectedValueOnce(new reconexao.ErroReconexao(409, 'A conexão do Open Finance desta conta está ativa no banco: não há o que refazer.'));
		const res = await chamar('refazerOpenFinance', { restrito: true });
		expect(res.statusCode).toBe(409);
		expect(contasMovimento.update).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('conta que não é bancária: 400 sem chamar a TecnoSpeed', async () => {
		contasMovimento.findOne.mockResolvedValue(conta({ tipo_conta: 'C' }));
		const res = await chamar('refazerOpenFinance', { restrito: true });
		expect(res.statusCode).toBe(400);
		expect(reconexao.refazer).not.toHaveBeenCalled();
	});

	test('confirmar: conexão em FALHA ou ainda não autorizada não conclui o vínculo, mesmo com o id da anterior', async () => {
		contasMovimento.findOne.mockResolvedValue(conta({ open_finance: false, openfinance_id: null }));
		for (const situacao of ['FALHA', 'REVOGADO', 'PENDENTE_ATIVACAO']) {
			global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ accounts: { accountHash: 'lekd76nPTV', statusOpenfinance: situacao, openfinanceId: 'd216' } }) }));
			const res = await chamar('confirmarOpenFinance', { body: { accountHash: 'lekd76nPTV' } });
			expect(res.statusCode).toBe(400);
			expect(res.corpo.vinculoConcluido).toBe(false);
		}
		expect(contasMovimento.update).not.toHaveBeenCalled();
	});
});
