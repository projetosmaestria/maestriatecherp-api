/*
 * Recusa x instabilidade do token da Receita num lugar só (decisão 6 da segunda entrega, docs/fiscal/credencial_cbs.md):
 * a função pura (credito_ibscbs/recusa_token.js), o cliente da Receita contra o simulador (recusa OAuth2, recusa
 * desconhecida, página HTML e Receita fora do ar) e o registro da recusa desconhecida em "formatos novos" (API TOKEN).
 * Rodar: npx jest test/fiscal/credencial_cbs_recusa
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', chave: () => 'teste', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(async () => []), executar: jest.fn(async () => 1), inserir: jest.fn(), emTransacao: jest.fn((t, f) => f('T')) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));
jest.mock('../../services/fiscal/painel_cbs/credencial', () => ({ aoObterToken: jest.fn(async () => false) }));
jest.mock('../../services/fiscal/painel_cbs/formato_novo', () => ({ conferirToken: jest.fn(async () => 1) }));
jest.mock('../../services/fiscal/painel_cbs/estrutura', () => ({ PRI: 'teste_principal', PUB: 'teste_publico', existe: jest.fn(async () => true) }));

const b = require('../../services/fiscal/dfe/banco');
const painel = require('../../services/fiscal/painel_cbs/credencial');
const formatoNovo = require('../../services/fiscal/painel_cbs/formato_novo');
const recusa = require('../../services/fiscal/credito_ibscbs/recusa_token');
const cliente = require('../../services/fiscal/credito_ibscbs/cliente');
const regras = require('../../services/fiscal/credencial_cbs/regras');
const teste = require('../../services/fiscal/credencial_cbs/teste');
const painelRegras = require('../../services/fiscal/painel_cbs/regras');
const simulada = require('../../demo/receita_cbs_simulada');

const BASE = '11222333';

describe('classificar (função pura)', () => {
	test.each([
		[401, '{"error":"invalid_client","error_description":"ClientSecret inválido"}', 'RECUSADA'],
		[400, '{"error":"invalid_client"}', 'RECUSADA'],
		[400, '{"error":"invalid_grant"}', 'RECUSADA'],
		[401, '{"error":"unauthorized_client"}', 'RECUSADA'],
		[200, '{"access_token":"x","expires_in":3600}', 'ACEITA'],
		[200, '{}', 'SEM_RESPOSTA'],
		[500, '{"error":"invalid_client"}', 'SEM_RESPOSTA'],
		[503, '{"error":"temporarily_unavailable"}', 'SEM_RESPOSTA'],
		[429, '{"error":"invalid_client"}', 'SEM_RESPOSTA'],
		[403, '{"error":"invalid_client"}', 'SEM_RESPOSTA'],
		[401, '{"error":"access_denied"}', 'SEM_RESPOSTA'],
		[400, '{"codigo":"X","detalhe":"fora do padrão"}', 'SEM_RESPOSTA'],
		[401, '<html><body><h1>401 Authorization Required</h1></body></html>', 'SEM_RESPOSTA'],
	])('%s %s → %s', (status, corpo, esperado) => expect(recusa.classificar({ status, corpo }).resultado).toBe(esperado));

	test('tempo esgotado e rede: SEM_RESPOSTA', () => {
		expect(recusa.classificar({ tempo: true })).toMatchObject({ resultado: 'SEM_RESPOSTA', mensagem: expect.stringMatching(/demorou/) });
		expect(recusa.classificar({ rede: true })).toMatchObject({ resultado: 'SEM_RESPOSTA', mensagem: expect.stringMatching(/conectar/) });
		expect(recusa.classificar({ status: 0 })).toMatchObject({ resultado: 'SEM_RESPOSTA' });
	});

	test('página HTML de gateway pelo tipo do conteúdo, mesmo com o código de recusa no texto', () => {
		const r = recusa.classificar({ status: 401, corpo: 'invalid_client', tipoConteudo: 'text/html; charset=utf-8' });
		expect(r).toMatchObject({ resultado: 'SEM_RESPOSTA', conhecido: true });
		expect(r.mensagem).toMatch(/página/);
	});

	test('recusa confirmada: a lista é só dos códigos padrão do OAuth2, todos provisórios', () => {
		expect(recusa.RECUSAS_CONFIRMADAS.every((r) => r.provisorio === true && [400, 401].includes(r.status))).toBe(true);
		expect([...new Set(recusa.RECUSAS_CONFIRMADAS.map((r) => r.error))].sort()).toEqual(['invalid_client', 'invalid_grant', 'unauthorized_client']);
		expect(recusa.classificar({ status: 401, corpo: '{"error":"invalid_client"}' })).toMatchObject({ conhecido: true, codigo: 'invalid_client', provisorio: true });
	});

	test('4xx desconhecido: mensagem da Receita cortada e sem HTML, formato novo sem segredo', () => {
		const r = recusa.classificar({ status: 400, corpo: JSON.stringify({ codigo: 'RF-1', detalhe: 'x', mensagem: `<b>Pedido</b> rejeitado https://receita/x?sig=ASSINATURA ${'y'.repeat(400)}`, client_secret: 'SEGREDO' }) });
		expect(r).toMatchObject({ resultado: 'SEM_RESPOSTA', conhecido: false, codigo: null, formato: { caminho: 'recusa:400:sem_codigo' } });
		expect(r.mensagem).toMatch(/erro 400 sem confirmar que a credencial é inválida: Pedido rejeitado/);
		expect(r.mensagem).not.toMatch(/<b>|ASSINATURA|https?:/);
		expect(r.mensagem.length).toBeLessThan(400);
		expect(r.formato.exemplo).not.toMatch(/SEGREDO|ASSINATURA/);
		expect(r.formato.exemplo.length).toBeLessThanOrEqual(100);
		expect(recusa.classificar({ status: 401, corpo: '{"error":"access_denied"}' }).formato.caminho).toBe('recusa:401:access_denied');
		expect(recusa.classificar({ status: 404, corpo: 'sem json' }).formato).toEqual({ caminho: 'recusa:404:sem_codigo', exemplo: 'corpo sem JSON' });
	});

	test('o erro de recusa do cliente segue valendo para o Testar (regras.classificar) e para o painel (ehRecusa)', () => {
		const erro = { credencial: true, http: 401, message: 'A Receita não aceitou o ClientId e o ClientSecret (invalid_client).' };
		expect(regras.classificar(erro).resultado).toBe('RECUSADA');
		expect(painelRegras.ehRecusa(erro)).toBe(true);
		expect(painelRegras.ehRecusa({ http: 400, message: 'x' })).toBe(false);
	});
});

describe('cliente da Receita contra o simulador', () => {
	let servidor; let env; let simular = {};
	beforeAll((pronto) => {
		servidor = simulada.criar({ dados: () => ({ simular }) });
		servidor.listen(0, '127.0.0.1', () => { env = { CBS_URL_API: `http://127.0.0.1:${servidor.address().port}` }; pronto(); });
	});
	afterAll((pronto) => { servidor.close(() => pronto()); });
	beforeEach(() => { jest.clearAllMocks(); simular = {}; });
	const credencial = (extra = {}) => ({ id: 'demo-1', segredo: 'segredo-demo', ambiente: 'PRODUCAO_RESTRITA', chave: `c${Math.random()}`, base: BASE, ...extra });

	test('ClientSecret errado: RECUSADA (OAuth2 invalid_client) e o painel marca a recusa', async () => {
		const e = await cliente.obterToken(credencial({ segredo: 'errado' }), { env }).catch((x) => x);
		expect(e).toMatchObject({ credencial: true, http: 401, status: 422, codigo: 'invalid_client' });
		expect(painel.aoObterToken).toHaveBeenCalledWith(expect.objectContaining({ base: BASE }), e);
		expect(formatoNovo.conferirToken).not.toHaveBeenCalled();
		expect(e.message).not.toMatch(/errado|demo-1/);
	});

	test('ClientId inexistente: RECUSADA', async () => {
		expect((await teste.testar(credencial({ id: 'outro-1' }), { env })).resultado).toBe('RECUSADA');
	});

	test('credencial revogada (modo credencial_recusada): RECUSADA', async () => {
		simular = { credencial_recusada: true };
		expect(await teste.testar(credencial(), { env })).toMatchObject({ resultado: 'RECUSADA', http: 401 });
	});

	test('recusa desconhecida (400 fora do padrão): SEM_RESPOSTA, formato novo da API TOKEN e o painel não marca a recusa', async () => {
		simular = { recusa_desconhecida: true };
		const e = await cliente.obterToken(credencial(), { env }).catch((x) => x);
		expect(e).toBeInstanceOf(cliente.ErroReceita);
		expect(e.credencial).toBeUndefined();
		expect(e.http).toBe(400);
		expect(formatoNovo.conferirToken).toHaveBeenCalledWith(expect.objectContaining({ caminho: 'recusa:400:sem_codigo' }));
		expect(painel.aoObterToken).not.toHaveBeenCalled();
		const r = await teste.testar(credencial(), { env });
		expect(r).toMatchObject({ resultado: 'SEM_RESPOSTA', mensagem: expect.stringMatching(/fora do padrão do OAuth2/) });
	});

	test('página HTML de gateway (502): SEM_RESPOSTA sem formato novo', async () => {
		simular = { token_html: true };
		const r = await teste.testar(credencial(), { env });
		expect(r).toMatchObject({ resultado: 'SEM_RESPOSTA', http: 502, mensagem: expect.stringMatching(/página/) });
		expect(r.mensagem).not.toMatch(/<html|Bad Gateway/);
		expect(formatoNovo.conferirToken).not.toHaveBeenCalled();
		expect(painel.aoObterToken).not.toHaveBeenCalled();
	});

	test('Receita fora do ar (503): SEM_RESPOSTA', async () => {
		simular = { token_fora: true };
		expect(await teste.testar(credencial(), { env })).toMatchObject({ resultado: 'SEM_RESPOSTA', mensagem: expect.stringMatching(/erro 503/) });
		expect(painel.aoObterToken).not.toHaveBeenCalled();
	});

	test('aceita: o painel limpa a recusa', async () => {
		expect((await teste.testar(credencial(), { env })).resultado).toBe('ACEITA');
		expect(painel.aoObterToken).toHaveBeenCalledWith(expect.objectContaining({ base: BASE }));
	});
});

describe('formato novo da API TOKEN', () => {
	const real = jest.requireActual('../../services/fiscal/painel_cbs/formato_novo');
	beforeEach(() => jest.clearAllMocks());

	test('sem o script_credencial_cbs_2 (enum sem TOKEN): só o console, nada gravado', async () => {
		b.consultar.mockResolvedValueOnce([{ n: 0 }]);
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		expect(await real.conferirToken({ caminho: 'recusa:400:sem_codigo', exemplo: '{}' })).toBe(0);
		expect(b.executar).not.toHaveBeenCalled();
		expect(erro).toHaveBeenCalledWith(expect.stringMatching(/script_credencial_cbs_2/));
		erro.mockRestore();
	});

	test('com o script: grava na API TOKEN', async () => {
		b.consultar.mockResolvedValueOnce([{ n: 1 }]);
		await real.conferirToken({ caminho: 'recusa:400:sem_codigo', exemplo: '{"campos":["codigo"]}' });
		expect(b.executar).toHaveBeenCalledWith(expect.stringMatching(/INSERT INTO teste_principal\.cbs_formato_novo/), expect.objectContaining({ api: 'TOKEN', caminho: 'recusa:400:sem_codigo' }));
	});
});
