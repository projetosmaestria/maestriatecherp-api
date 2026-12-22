/*
 * Vínculo da conta movimento com o Open Finance (TecnoSpeed): o botão "Open Finance" não cria outro cadastro quando a conta
 * bancária já tem a conexão ativa, e o cadastro novo sem link não substitui o hash da conta (maringatec, 14/12/2026: cada
 * clique criava um cadastro que voltava sem link e trocava o hash que tinha a conexão).
 * Sem banco e sem rede (fetch e modelos simulados). Rodar: npx jest test/financeiro/open_finance_vinculo
 */

const resposta = (status, corpo) => ({
	ok: status >= 200 && status < 300,
	status,
	json: async () => corpo,
	text: async () => JSON.stringify(corpo),
	headers: { get: () => null },
});

describe('open_finance_vinculo.procurar', () => {
	const vinculo = require('../../services/financeiro/open_finance_vinculo');
	const dados = { bankCode: '033', agency: '4541', accountNumber: '13011534' };
	const base = { urlBase: 'https://tec', headers: { payercpfcnpj: '63354659000166' }, dados };
	let rotas;
	beforeEach(() => {
		rotas = {};
		global.fetch = jest.fn(async (url) => {
			const r = rotas[url.replace('https://tec', '')];
			return r ? resposta(...r) : resposta(404, { message: 'não encontrado' });
		});
	});

	test('hash da conta com a conexão ativa: usa ele', async () => {
		rotas['/account/hk0XVDLCUd'] = [200, { accounts: { accountHash: 'hk0XVDLCUd', openfinanceId: 'of-1' } }];
		const r = await vinculo.procurar({ ...base, hashAtual: 'hk0XVDLCUd' });
		expect(r).toEqual({ ativo: { accountHash: 'hk0XVDLCUd', openfinanceId: 'of-1' } });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test('hash da conta aguardando o consentimento: reenvia o link dele', async () => {
		rotas['/account/abc'] = [200, { accountHash: 'abc', openfinanceId: '', statusOpenfinance: 'PENDENTE_ATIVACAO', openfinanceLink: 'https://link' }];
		const r = await vinculo.procurar({ ...base, hashAtual: 'abc' });
		expect(r).toEqual({ pendente: { accountHash: 'abc', openfinanceLink: 'https://link' } });
	});

	test('caso da maringatec: hash da conta sem link, a conexão ativa está em outro cadastro da mesma conta', async () => {
		rotas['/account/un3l9g13En'] = [200, { accountHash: 'un3l9g13En', openfinanceId: '', statusOpenfinance: 'PENDENTE_ATIVACAO', openfinanceLink: null }];
		rotas['/account'] = [200, { accounts: [
			{ accountHash: 'un3l9g13En', bankCode: '033', agency: '45410', accountNumber: '013011534' },
			{ accountHash: 'outraConta', bankCode: '033', agency: '45410', accountNumber: '99999' },
			{ accountHash: 'hk0XVDLCUd', bankCode: '033', agency: '45410', accountNumber: '013011534' },
		] }];
		rotas['/account/hk0XVDLCUd'] = [200, { accountHash: 'hk0XVDLCUd', openfinanceId: 'of-1' }];
		const r = await vinculo.procurar({ ...base, hashAtual: 'un3l9g13En' });
		expect(r).toEqual({ ativo: { accountHash: 'hk0XVDLCUd', openfinanceId: 'of-1' } });
		// Não consultou a conta de outro número
		expect(fetch.mock.calls.map(([u]) => u)).not.toContain('https://tec/account/outraConta');
	});

	test('situação na lista: ATIVO serve direto, INATIVO (revogada) não, mesmo com id', async () => {
		rotas['/account'] = [200, [
			{ accountHash: 'revogada', bankCode: '33', agency: '4541', accountNumber: '13011534', openfinanceId: 'velho', statusOpenfinance: 'INATIVO' },
			{ accountHash: 'boa', bankCode: '033', agency: '4541', accountNumber: '13011534', openfinanceId: 'of-2', statusOpenfinance: 'ATIVO' },
		]];
		const r = await vinculo.procurar(base);
		expect(r).toEqual({ ativo: { accountHash: 'boa', openfinanceId: 'of-2' } });
	});

	test('cadastro com o extrato desligado: avisa, e religar() manda o PUT', async () => {
		rotas['/account/abc'] = [200, { accountHash: 'abc', statusOpenfinance: 'PENDENTE_ATIVACAO', openfinanceLink: 'https://link', statementActived: false }];
		expect(await vinculo.procurar({ ...base, hashAtual: 'abc' })).toEqual({ pendente: { accountHash: 'abc', openfinanceLink: 'https://link' }, desligado: true });
		expect(await vinculo.religar({ ...base, accountHash: 'abc' })).toBe(true);
		expect(fetch).toHaveBeenLastCalledWith('https://tec/account/abc', { method: 'PUT', headers: base.headers, body: '{"statementActived":true}' });
		expect(await vinculo.religar({ ...base, accountHash: 'naoexiste' })).toBe(false);
	});

	test('nada aproveitável ou TecnoSpeed recusando a consulta: null (segue o cadastro novo)', async () => {
		expect(await vinculo.procurar(base)).toBeNull();
		rotas['/account'] = [401, { message: 'CNPJ ou TOKEN incorretos' }];
		expect(await vinculo.procurar({ ...base, hashAtual: 'x' })).toBeNull();
		global.fetch = jest.fn(async () => { throw new Error('ECONNRESET'); });
		expect(await vinculo.procurar({ ...base, hashAtual: 'x' })).toBeNull();
	});
});

describe('POST /contas_movimento/:id/open_finance', () => {
	jest.resetModules();
	jest.doMock('../../models/financeiro/contas_movimento', () => ({ findOne: jest.fn(), update: jest.fn(async () => [1]) }));
	jest.doMock('../../models/financeiro/mv_conta', () => ({}));
	jest.doMock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ cnpj: '63.354.659/0001-66', razao_social: 'MARINGATEC' })) }));
	jest.doMock('../../models/financeiro/banco', () => ({}));
	jest.doMock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
	jest.doMock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
	jest.doMock('../../utils/banco_empresa', () => ({ porEmpresa: (f) => { const v = f(); return () => v; } }));
	jest.doMock('../../utils/filiais_usuario', () => ({}));
	jest.doMock('../../services/financeiro/contas_acesso', () => ({ visivel: jest.fn(async () => true) }));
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
		conferirEmpresa: jest.fn(async () => {}),
		gerarProtocoloExtrato: jest.fn(async () => ({ ok: true })),
		sincronizarConta: jest.fn(async () => {}),
	}));
	jest.doMock('../../services/financeiro/open_finance_vinculo', () => ({ procurar: jest.fn(), religar: jest.fn(async () => true) }));
	jest.doMock('../../services/financeiro/open_finance_licenca', () => {
		class ErroLicenca extends Error { constructor(m, s) { super(m); this.status = s; } }
		return { conferirVaga: jest.fn(async () => ({ conferida: true })), ErroLicenca };
	});

	const contasMovimento = require('../../models/financeiro/contas_movimento');
	const auditoria = require('../../utils/auditoria');
	const helper = require('../../utils/helper.util');
	const vinculo = require('../../services/financeiro/open_finance_vinculo');
	const licenca = require('../../services/financeiro/open_finance_licenca');
	const controller = require('../../controllers/financeiro/contas_movimento');

	const conta = (extra = {}) => {
		const dados = { codigo: 5, filial: 1, nome: 'SANTANDER', tipo_conta: 'B', banco: '033-7', agencia: '4541-0', conta: '013011534-4', open_finance: false, openfinance_hash: 'un3l9g13En', ...extra };
		return { ...dados, get: () => ({ ...dados }), reload: jest.fn(async () => {}) };
	};
	const chamar = async () => {
		const res = { statusCode: 200, corpo: null, status(c) { this.statusCode = c; return this; }, json(b) { this.corpo = b; return this; } };
		await controller.openFinance({ params: { id: 5 }, body: {}, userId: 1 }, res);
		return res;
	};
	let postAccount;
	beforeEach(() => {
		jest.clearAllMocks();
		contasMovimento.findOne.mockResolvedValue(conta());
		postAccount = null;
		global.fetch = jest.fn(async (url, op) => {
			if (url.endsWith('/payer')) return resposta(201, {});
			if (url.endsWith('/account') && op.method === 'POST') { postAccount = JSON.parse(op.body); return resposta(201, accountCriada); }
			return resposta(404, {});
		});
	});
	let accountCriada;

	test('cadastros repetidos: só o acesso restrito confere e limpa (403 para os demais, mesmo supervisor)', async () => {
		for (const acao of ['openFinanceRepetidos', 'limparOpenFinanceRepetidos']) {
			const res = { statusCode: 200, corpo: null, status(c) { this.statusCode = c; return this; }, json(b) { this.corpo = b; return this; } };
			await controller[acao]({ params: {}, body: {}, userId: 1, supervisor: 'S', restrito: false }, res);
			expect(res.statusCode).toBe(403);
			expect(res.corpo.message).toContain('acesso restrito');
		}
		expect(global.fetch).not.toHaveBeenCalled();
	});

	test('sem vaga na licença da MaestriaTech: 409, sem procurar nem cadastrar na TecnoSpeed', async () => {
		licenca.conferirVaga.mockRejectedValueOnce(new licenca.ErroLicenca('Limite de contas do Open Finance atingido: 1 em uso de 1 contratada(s).', 409));
		const res = await chamar();
		expect(res.statusCode).toBe(409);
		expect(res.corpo).toMatchObject({ success: false, licenca: true, message: expect.stringContaining('Limite') });
		expect(licenca.conferirVaga).toHaveBeenCalledWith({ titular: '63354659000166', contaAtual: 5 });
		expect(vinculo.procurar).not.toHaveBeenCalled();
		expect(postAccount).toBeNull();
		expect(contasMovimento.update).not.toHaveBeenCalled();
	});

	test('MaestriaTech sem resposta: 503, sem cadastrar', async () => {
		licenca.conferirVaga.mockRejectedValueOnce(new licenca.ErroLicenca('Não foi possível conferir na MaestriaTech.', 503));
		const res = await chamar();
		expect(res.statusCode).toBe(503);
		expect(postAccount).toBeNull();
	});

	test('conexão ativa encontrada: conclui o vínculo com ela, sem cadastrar de novo', async () => {
		vinculo.procurar.mockResolvedValue({ ativo: { accountHash: 'hk0XVDLCUd', openfinanceId: 'of-1' } });
		const res = await chamar();
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ success: true, vinculoConcluido: true, reaproveitado: true, accountHash: 'hk0XVDLCUd' });
		expect(postAccount).toBeNull();
		expect(contasMovimento.update).toHaveBeenCalledWith(
			{ open_finance: true, openfinance_id: 'of-1', openfinance_hash: 'hk0XVDLCUd' }, { where: { codigo: 5 } });
		expect(auditoria.registrar).toHaveBeenCalled();
		// Procurou com o hash da conta e os dados da conta bancária
		expect(vinculo.procurar.mock.calls[0][0]).toMatchObject({ hashAtual: 'un3l9g13En', dados: { bankCode: '033', agency: '4541', accountNumber: '013011534' } });
	});

	test('cadastro da conta aguardando o consentimento: devolve o link dele, sem cadastrar de novo nem gravar', async () => {
		vinculo.procurar.mockResolvedValue({ pendente: { accountHash: 'un3l9g13En', openfinanceLink: 'https://link' } });
		const res = await chamar();
		expect(res.corpo).toMatchObject({ success: true, openfinanceLink: 'https://link', accountHash: 'un3l9g13En' });
		expect(postAccount).toBeNull();
		expect(contasMovimento.update).not.toHaveBeenCalled();
	});

	test('cadastro com o extrato desligado (pendente que a MaestriaTech desligou): religa antes de devolver o link', async () => {
		vinculo.procurar.mockResolvedValue({ pendente: { accountHash: 'un3l9g13En', openfinanceLink: 'https://link' }, desligado: true });
		const res = await chamar();
		expect(vinculo.religar).toHaveBeenCalledWith(expect.objectContaining({ accountHash: 'un3l9g13En' }));
		expect(res.corpo).toMatchObject({ success: true, openfinanceLink: 'https://link' });
		vinculo.religar.mockResolvedValueOnce(false);
		const recusa = await chamar();
		expect(recusa.statusCode).toBe(502);
		expect(contasMovimento.update).not.toHaveBeenCalled();
	});

	test('cadastro novo sem link: 409 com o motivo da TecnoSpeed e o hash da conta não é trocado', async () => {
		vinculo.procurar.mockResolvedValue(null);
		accountCriada = { accounts: [{ accountHash: 'hxnoouTUv_', openfinanceLink: null, openfinanceLinkUnavailableReason: 'Não é possível seguir com a conexão: esta conta bancária já tem uma conexão Open Finance ativa em outro cadastro deste pagador.' }] };
		const res = await chamar();
		expect(postAccount).not.toBeNull();
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/já tem uma conexão Open Finance ativa em outro cadastro/);
		expect(contasMovimento.update).not.toHaveBeenCalled();
	});

	test('cadastro novo com link: grava o hash e devolve o link (como antes)', async () => {
		vinculo.procurar.mockResolvedValue(null);
		accountCriada = { accounts: [{ accountHash: 'novo', openfinanceLink: 'https://conector' }] };
		const res = await chamar();
		expect(res.corpo).toMatchObject({ success: true, openfinanceLink: 'https://conector', accountHash: 'novo' });
		expect(contasMovimento.update).toHaveBeenCalledWith({ openfinance_hash: 'novo' }, { where: { codigo: 5 } });
	});

	test('conta já habilitada: 400 e nenhuma chamada à TecnoSpeed', async () => {
		contasMovimento.findOne.mockResolvedValue(conta({ open_finance: true }));
		const res = await chamar();
		expect(res.statusCode).toBe(400);
		expect(fetch).not.toHaveBeenCalled();
		expect(vinculo.procurar).not.toHaveBeenCalled();
	});

	test('sem a permissão 122.03: 403 e nenhuma chamada à TecnoSpeed', async () => {
		helper.verificarPermissao.mockResolvedValueOnce(false);
		const res = await chamar();
		expect(res.statusCode).toBe(403);
		expect(fetch).not.toHaveBeenCalled();
	});
});
