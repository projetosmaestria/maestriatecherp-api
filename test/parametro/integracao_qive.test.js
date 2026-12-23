// Integrações > Qive (controllers/parametro/integracao_qive.js) — banco, permissão e HTTP trocados: nada sai da máquina.
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1 })) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', porEmpresa: (f) => { const c = f(); return () => c; } }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../services/fiscal/dfe/configuracao', () => ({ bancoAtualizado: jest.fn(async () => true), ler: jest.fn(async () => ({ processadoPor: 'DESKTOP' })) }));
jest.mock('../../controllers/parametro/integracoes', () => ({ registrarAtivacao: jest.fn(async () => true) }));
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, m) { super(m); this.status = status; } }
	return { ErroBaixa, consultar: jest.fn(), PRI: () => 'x_principal' };
});
jest.mock('node-fetch', () => jest.fn());

const db = require('../../databases/sq_principal');
const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const dfe = require('../../services/fiscal/dfe/configuracao');
const loja = require('../../controllers/parametro/integracoes');
const fetch = require('node-fetch');
const c = require('../../controllers/parametro/integracao_qive');

const GRAVADA = { ID: 7, EMPRESA_ID: 1, ATIVO: 'N', HOMOLOGACAO: 'N', API_ID: 'id-secreto', API_KEY: 'key-secreta' };
const pedir = async (acao, body = {}) => {
	const r = { status: 200 };
	const res = { status(s) { r.status = s; return res; }, json(j) { r.corpo = j; return res; } };
	await c[acao]({ params: { id: '1' }, body, userId: 9 }, res);
	return r;
};
const escrita = () => db.query.mock.calls.find(([sql]) => /^(UPDATE|INSERT)/.test(sql));

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.liberada.mockResolvedValue(true);
	dfe.ler.mockResolvedValue({ processadoPor: 'DESKTOP' });
	b.consultar.mockResolvedValue([GRAVADA]);
	db.query.mockResolvedValue([{ id: 7 }]);
	delete process.env.QIVE_LIBERADO;
	process.env.QIVE_URL_BASE = 'http://127.0.0.1:9';
});
afterAll(() => { delete process.env.QIVE_URL_BASE; });

describe('consultar', () => {
	test('nunca devolve as chaves', async () => {
		const r = await pedir('obter');
		expect(r.corpo).toEqual({ empresa_id: 1, configurado: true, ativo: 'N', homologacao: 'N', api_id_configurado: true, chave_configurada: true });
		expect(JSON.stringify(r.corpo)).not.toMatch(/secret/);
	});
	test('sem linha gravada: desligada e em homologação, como o desktop', async () => {
		b.consultar.mockResolvedValue([]);
		expect((await pedir('obter')).corpo).toMatchObject({ configurado: false, ativo: 'N', homologacao: 'S', api_id_configurado: false });
	});
	test('403 sem permissão e 404 para empresa não liberada', async () => {
		filiais.liberada.mockResolvedValue(false);
		expect((await pedir('obter')).status).toBe(404);
		helper.verificarPermissao.mockResolvedValue(false);
		expect((await pedir('obter')).status).toBe(403);
		expect((await pedir('salvar', { ativo: 'S' })).status).toBe(403);
		expect((await pedir('testar')).status).toBe(403);
		expect(escrita()).toBeUndefined();
	});
	test('na transição, a 315 também abre', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => p === '315.01');
		expect((await pedir('obter')).status).toBe(200);
		expect((await pedir('salvar', { ativo: 'N' })).status).toBe(403);
	});
});

describe('gravar', () => {
	test('chaves em branco mantêm as atuais, e a integração automática não é tocada', async () => {
		expect((await pedir('salvar', { ativo: 'S', homologacao: 'N', api_id: ' ', api_key: '' })).status).toBe(200);
		const [sql] = escrita();
		expect(sql).toMatch(/^UPDATE/);
		expect(sql).not.toMatch(/API_ID|API_KEY|INTEGRACAO_AUTOMATICA/);
		expect(loja.registrarAtivacao).toHaveBeenCalledWith(expect.anything(), 1, 'qive');
	});
	test('troca só a chave informada, e o log não mostra o valor', async () => {
		await pedir('salvar', { api_key: 'nova-chave' });
		const [sql, op] = escrita();
		expect(sql).toMatch(/API_KEY = :apiKey/);
		expect(sql).not.toMatch(/API_ID =/);
		expect(op.replacements).toMatchObject({ apiKey: 'nova-chave', ativo: 'N' });
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.depois).toMatchObject({ api_id: 'configurada', api_key: 'alterada' });
		expect(JSON.stringify(log)).not.toMatch(/nova-chave|secret/);
	});
	test('para ligar, as duas chaves são obrigatórias', async () => {
		b.consultar.mockResolvedValue([]);
		const r = await pedir('salvar', { ativo: 'S', api_id: 'a' });
		expect(r.status).toBe(422);
		expect(r.corpo.campos).toEqual(['Para ligar, informe a API KEY']);
		expect(escrita()).toBeUndefined();
	});
	test('chave com espaço ou acento é recusada', async () => {
		expect((await pedir('salvar', { api_id: 'a b', api_key: 'ç' })).corpo.campos).toHaveLength(2);
	});
	test('primeira gravação inclui a linha', async () => {
		b.consultar.mockResolvedValueOnce([]);
		db.query.mockResolvedValueOnce([]);
		expect((await pedir('salvar', { ativo: 'S', homologacao: 'N', api_id: 'a', api_key: 'k' })).status).toBe(200);
		expect(escrita()[0]).toMatch(/^INSERT/);
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ acao: 'I', antes: null, depois: { api_id: 'configurada' } });
	});
	test('não liga quando a busca na SEFAZ é do MaestriaTech (bloqueio 656); desligar continua podendo', async () => {
		dfe.ler.mockResolvedValue({ processadoPor: 'WEB' });
		const r = await pedir('salvar', { ativo: 'S' });
		expect(r.status).toBe(409);
		expect(r.corpo.message).toMatch(/656/);
		expect(escrita()).toBeUndefined();
		b.consultar.mockResolvedValue([{ ...GRAVADA, ATIVO: 'S' }]);
		expect((await pedir('salvar', { ativo: 'N' })).status).toBe(200);
	});
});

describe('testar conexão', () => {
	const responder = (status, corpo) => fetch.mockResolvedValue({ ok: status < 300, status, headers: { get: () => null }, json: async () => corpo });
	test('usa os dados da tela e não grava nada', async () => {
		responder(200, { status: { message: 'Ok' }, count: 0, data: [] });
		expect((await pedir('testar', { api_key: 'da-tela', homologacao: 'S' })).corpo).toEqual({ ok: true, ambiente: 'homologação' });
		const [url, op] = fetch.mock.calls[0];
		expect(url).toMatch(/\/v1\/nfe\/received\?.*limit=1&cursor=0$/);
		expect(op.headers).toMatchObject({ 'X-API-ID': 'id-secreto', 'X-API-KEY': 'da-tela' });
		expect(escrita()).toBeUndefined();
	});
	test('acesso recusado explica sem mandar para a própria tela', async () => {
		responder(401, {});
		const r = await pedir('testar');
		expect(r.corpo.ok).toBe(false);
		expect(r.corpo.motivo).toBe('A Qive recusou o acesso da empresa (API ID ou API KEY inválidos).');
	});
	test('sem as chaves não chama a Qive; servidor sem liberação também não', async () => {
		b.consultar.mockResolvedValue([]);
		expect((await pedir('testar')).corpo.ok).toBe(false);
		b.consultar.mockResolvedValue([GRAVADA]);
		delete process.env.QIVE_URL_BASE;
		expect((await pedir('testar')).corpo.motivo).toMatch(/QIVE_LIBERADO/);
		expect(fetch).not.toHaveBeenCalled();
	});
});

test('o filtro de credenciais da API não tira nenhum campo da resposta da tela', () => {
	const tela = c._teste.paraTela(1, { ativo: true, homologacao: false, apiId: 'a', apiKey: 'k' });
	const { ehCredencial } = require('../../utils/credenciais');
	expect(Object.keys(tela).filter((k) => ehCredencial(k))).toEqual([]);
});
