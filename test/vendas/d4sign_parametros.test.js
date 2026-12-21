/*
 * Integrações > D4Sign (controllers/parametro/integracao_d4sign.js), sem banco; a D4Sign é o simulador local
 * (demo/assinatura_simulado.js): 403 com o caminho, empresa não liberada, token e chave nunca voltam, 422 (token para
 * ligar, status inexistente, cofre/pasta), segredos vazios mantêm os gravados, sem "altera o status" os status zeram (como
 * o desktop), base sem as colunas do SAX Web, teste de conexão (cofres) e pastas com a trava de ambiente, auditoria.
 * Rodar: npx jest test/vendas/d4sign_parametros.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, repl) => {
	executadas.push({ sql, repl });
	const r = regras.find(([p]) => p.test(sql));
	if (!r) return [];
	return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (fn) => fn('TX')),
	query: jest.fn(async (sql, o = {}) => responder(sql, o.replacements || {})),
}));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async ({ where }) => (where.codigo <= 2 ? { codigo: where.codigo } : null)) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, banco: (n) => `teste_${n}`, prefixo: () => 'teste',
	porEmpresa: (f) => { const o = f(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1) }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async (t, l) => l) }));
jest.mock('../../controllers/parametro/integracoes', () => ({ registrarAtivacao: jest.fn(async () => true) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const parametrosCliente = require('../../utils/parametros_cliente');
const integracoes = require('../../controllers/parametro/integracoes');
const d4 = require('../../controllers/parametro/integracao_d4sign');
const simulador = require('../../demo/assinatura_simulado');

function pedir(fn, req) {
	return new Promise((ok) => {
		const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
		Promise.resolve(fn({ userId: 7, headers: {}, params: { id: 1 }, query: {}, body: {}, ...req }, res));
	});
}
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const gravacoes = () => executadas.filter((e) => /^\s*(INSERT|UPDATE)/i.test(e.sql));

let linha;
beforeEach(() => {
	jest.clearAllMocks();
	regras.length = 0;
	executadas.length = 0;
	helper.verificarPermissao.mockImplementation(async () => true);
	parametrosCliente.colunasExistentes.mockImplementation(async (t, l) => l);
	delete process.env.ASSINATURA_LIBERADA;
	linha = {
		ID: 3, EMPRESA_ID: 1, ATIVO: 'S', URL: 'https://secure.d4sign.com.br', TOKEN: 'token-gravado', CHAVE: 'chave-gravada', SALVA_CONTRATO: 'N',
		ALTERA_STATUS: 'S', STATUS_SOLICITACAO_ASSINATURA: 4, STATUS_ASSINATURA_CONCLUIDA: 0, COFRE_PADRAO: 'cofre-ficticio-0001', PASTA_PADRAO: null,
	};
	regras.push([/FROM teste_principal\.integracao_assinaturaeletronicad4sign WHERE EMPRESA_ID/, () => (linha ? [linha] : [])]);
	regras.push([/FROM teste_publico\.cad_status WHERE CODIGO/, (r) => ([4, 8].includes(r.codigo) ? [{ d: `Status ${r.codigo}` }] : [])]);
});

describe('Integrações > D4Sign: configuração', () => {
	test('consultar sem 1014.01 nem 315.01: 403 com o caminho', async () => {
		negar('1014.01', '315.01');
		const r = await pedir(d4.obter);
		expect(r.status).toBe(403);
		expect(r.corpo.message).toMatch(/1014 - Parâmetros das integrações/);
	});
	test('empresa não liberada: 404', async () => {
		expect((await pedir(d4.obter, { params: { id: 2 } })).status).toBe(404);
	});
	test('token e chave nunca voltam; ambiente pela URL e nomes dos status', async () => {
		const r = await pedir(d4.obter);
		expect(r.status).toBe(200);
		expect(JSON.stringify(r.corpo)).not.toMatch(/token-gravado|chave-gravada/);
		expect(r.corpo).toMatchObject({ ativo: 'S', ambiente: 'producao', possui_token: true, possui_chave: true, status_solicitacao: 4, status_solicitacao_nome: 'Status 4', cofre_padrao: 'cofre-ficticio-0001' });
		linha.URL = 'https://sandbox.d4sign.com.br/';
		expect((await pedir(d4.obter)).corpo.ambiente).toBe('sandbox');
		linha.URL = 'http://127.0.0.1:3096/d4sign';
		expect((await pedir(d4.obter)).corpo).toMatchObject({ ambiente: 'outro', url: 'http://127.0.0.1:3096/d4sign' });
	});
	test('sem configuração: padrões (produção, desligada)', async () => {
		linha = null;
		expect((await pedir(d4.obter)).corpo).toMatchObject({ configurado: false, ativo: 'N', ambiente: 'producao', possui_token: false });
	});
});

describe('Integrações > D4Sign: gravar', () => {
	test('sem 1014.03 nem 315.03: 403 e nada gravado', async () => {
		negar('1014.03', '315.03');
		expect((await pedir(d4.salvar, { body: { ativo: 'N' } })).status).toBe(403);
		expect(gravacoes()).toHaveLength(0);
	});
	test('422 lista tudo: ligar sem token, status inexistente, outro endereço inválido, pasta sem cofre', async () => {
		linha = null;
		const r = await pedir(d4.salvar, { body: { ativo: 'S', ambiente: 'outro', url: 'ftp://x', altera_status: 'S', status_solicitacao: 99, pasta_padrao: 'pasta-ficticia-0001' } });
		expect(r.status).toBe(422);
		expect(r.corpo.campos).toEqual(expect.arrayContaining([
			'Endereço da D4Sign inválido (comece com https://)', 'Para ligar, informe o token da D4Sign',
			'Status ao solicitar a assinatura: o status 99 não existe', 'Escolha o cofre da pasta padrão',
		]));
		expect(gravacoes()).toHaveLength(0);
	});
	test('altera o status sem nenhum status: 422', async () => {
		const r = await pedir(d4.salvar, { body: { altera_status: 'S', status_solicitacao: 0, status_concluida: 0 } });
		expect(r.status).toBe(422);
	});
	test('token e chave vazios mantêm os gravados; sem "altera o status" os status zeram; auditoria sem os segredos', async () => {
		const r = await pedir(d4.salvar, { body: { ativo: 'S', ambiente: 'sandbox', token: '', chave: '', altera_status: 'N', status_solicitacao: 4, cofre_padrao: 'cofre-ficticio-0002', pasta_padrao: 'pasta-ficticia-0003' } });
		expect(r.status).toBe(200);
		const up = gravacoes()[0];
		expect(up.sql).toMatch(/UPDATE teste_principal\.integracao_assinaturaeletronicad4sign SET/);
		expect(up.sql).not.toMatch(/TOKEN = |CHAVE = /);
		expect(up.repl).toMatchObject({ url: 'https://sandbox.d4sign.com.br', altera: 'N', solicitacao: 0, concluida: 0, cofre: 'cofre-ficticio-0002', pasta: 'pasta-ficticia-0003', id: 3 });
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log).toMatchObject({ tabela: 'integracao_assinaturaeletronicad4sign', acao: 'A', registroId: 1 });
		expect(JSON.stringify(log)).not.toMatch(/token-gravado|chave-gravada/);
		expect(integracoes.registrarAtivacao).toHaveBeenCalledWith(expect.anything(), 1, 'd4sign');
	});
	test('primeira configuração: INSERT com token e chave, auditoria "configurado"', async () => {
		linha = null;
		const r = await pedir(d4.salvar, { body: { ativo: 'S', ambiente: 'producao', token: 'novo-token', chave: 'nova-chave', salva_contrato: 'S', altera_status: 'S', status_solicitacao: 4, status_concluida: 8 } });
		expect(r.status).toBe(200);
		const ins = gravacoes()[0];
		expect(ins.sql).toMatch(/INSERT INTO teste_principal\.integracao_assinaturaeletronicad4sign \(EMPRESA_ID, ATIVO, URL, TOKEN, CHAVE, SALVA_CONTRATO, ALTERA_STATUS, STATUS_SOLICITACAO_ASSINATURA, STATUS_ASSINATURA_CONCLUIDA, COFRE_PADRAO, PASTA_PADRAO\)/);
		expect(ins.repl).toMatchObject({ empresa: 1, token: 'novo-token', chave: 'nova-chave', salva: 'S', solicitacao: 4, concluida: 8 });
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.acao).toBe('I');
		expect(log.depois).toMatchObject({ token: 'configurado', chave: 'configurada' });
	});
	test('base sem as colunas do MaestriaTech: grava só as do desktop', async () => {
		parametrosCliente.colunasExistentes.mockImplementation(async () => []);
		const r = await pedir(d4.salvar, { body: { ativo: 'S', cofre_padrao: 'cofre-ficticio-0002', status_concluida: 8 } });
		expect(r.status).toBe(200);
		const up = gravacoes()[0];
		expect(up.sql).not.toMatch(/COFRE_PADRAO|STATUS_ASSINATURA_CONCLUIDA/);
	});
});

describe('Integrações > D4Sign: testar conexão e pastas (simulador)', () => {
	let sim;
	let porta;
	beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
	afterAll(() => sim.fechar());

	test('sem 1014.06 nem 315.03: 403', async () => {
		negar('1014.06', '315.03');
		expect((await pedir(d4.testar)).status).toBe(403);
	});
	test('endereço externo sem ASSINATURA_LIBERADA=S: não sai da máquina', async () => {
		const espiao = jest.spyOn(global, 'fetch');
		const r = await pedir(d4.testar);
		expect(r.corpo).toMatchObject({ ok: false });
		expect(r.corpo.motivo).toMatch(/desligadas neste servidor/);
		expect(espiao).not.toHaveBeenCalled();
		espiao.mockRestore();
	});
	test('com o acesso da tela (sem gravar): lista os cofres; token errado vira motivo', async () => {
		const url = `http://127.0.0.1:${porta}/d4sign`;
		const r = await pedir(d4.testar, { body: { ambiente: 'outro', url, token: simulador.TOKEN_D4, chave: simulador.CHAVE_D4 } });
		expect(r.corpo).toMatchObject({ ok: true, simulador: true });
		expect(r.corpo.cofres.map((c) => c.uuid)).toEqual(['cofre-ficticio-0001', 'cofre-ficticio-0002']);
		expect(gravacoes()).toHaveLength(0);
		const errado = await pedir(d4.testar, { body: { ambiente: 'outro', url, token: 'outro', chave: simulador.CHAVE_D4 } });
		expect(errado.corpo).toMatchObject({ ok: false });
		expect(errado.corpo.motivo).toMatch(/recusou/);
	});
	test('pastas do cofre; cofre inválido: 422', async () => {
		const url = `http://127.0.0.1:${porta}/d4sign`;
		const r = await pedir(d4.pastas, { body: { ambiente: 'outro', url, token: simulador.TOKEN_D4, chave: simulador.CHAVE_D4, cofre: 'cofre-ficticio-0001' } });
		expect(r.status).toBe(200);
		expect(r.corpo.pastas).toEqual([{ uuid: 'pasta-ficticia-0001', nome: 'Clientes' }, { uuid: 'pasta-ficticia-0002', nome: 'Fornecedores' }]);
		expect((await pedir(d4.pastas, { body: { cofre: '../x' } })).status).toBe(422);
	});
});
