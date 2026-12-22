/*
 * Monitor interno da CBS — parte HTTP: entrada pelo Acesso restrito (Xkey simulada), chave própria (sem chave e chave de
 * outro tipo: 401), lista guardada com a chave, filtros repassados, exportação XLSX/CSV e o modo de demonstração (só
 * com banco único local de demonstração, nunca em produção).
 * Rodar: npx jest test/fiscal/monitor_cbs_controller
 */
process.env.SECRET = process.env.SECRET || 'segredo-de-teste';
jest.mock('../../services/geral/acesso_restrito', () => ({ listarEmpresas: jest.fn(), MSG_SEM_ACESSO: 'Sem acesso.' }));
jest.mock('../../services/fiscal/monitor_cbs/monitor', () => ({ montar: jest.fn() }));
jest.mock('../../services/vendas/colaborador_acesso', () => ({ verificarLogin: jest.fn() }));
const jwt = require('jsonwebtoken');
const acessoRestrito = require('../../services/geral/acesso_restrito');
const monitor = require('../../services/fiscal/monitor_cbs/monitor');
const acesso = require('../../services/fiscal/monitor_cbs/acesso');
const ctrl = require('../../controllers/fiscal/monitor_cbs');
const atualizarBanco = require('../../controllers/geral/atualizar_banco');

const res = () => ({
	statusCode: 200, cabecalhos: {},
	status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; },
	set(k, v) { this.cabecalhos[k] = v; return this; }, send(c) { this.corpo = c; return this; },
});
const chamar = async (fn, req = {}) => { const r = res(); await ctrl[fn]({ headers: {}, query: {}, params: {}, body: {}, ip: '200.1.2.3', ...req }, r); return r; };
const LISTA = [{ cnpj: '11222333000181', nome: 'Exemplo', servidor_proprio: false }];
const MONITOR = { gerado_em: '2026-12-22 09:00:00', em_cache: false, em_andamento: false, resumo: {}, instabilidade: [], formatos_novos: [], empresas: [{ cnpj: '11222333000181', nome: 'Exemplo', prefixo: 'ex', situacao: 'OK', situacao_rotulo: 'OK', motivos: [], raizes: [] }] };

beforeEach(() => {
	acesso._sessoes.clear();
	jest.spyOn(console, 'log').mockImplementation(() => {});
	acessoRestrito.listarEmpresas.mockResolvedValue(LISTA);
	monitor.montar.mockResolvedValue(MONITOR);
});

async function entrar() {
	const r = await chamar('entrar', { body: { email: 'suporte@xkey.com', senha: 'x' } });
	return r.corpo.chave;
}

test('entrar: confere na MaestriaTech, devolve a chave de 12 h com tipo próprio e registra no log', async () => {
	const r = await chamar('entrar', { body: { email: ' suporte@xkey.com ', senha: 'x' } });
	expect(r.statusCode).toBe(200);
	expect(acessoRestrito.listarEmpresas).toHaveBeenCalledWith('suporte@xkey.com', 'x');
	const d = jwt.verify(r.corpo.chave, process.env.SECRET);
	expect(d).toMatchObject({ t: 'monitor_cbs', email: 'suporte@xkey.com' });
	expect(d.exp - d.iat).toBe(12 * 60 * 60);
	expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[Monitor CBS] Entrada de suporte@xkey.com: 1 empresa(s)'));
});

test('entrar sem acesso na MaestriaTech: 401 com a mensagem; sem os campos: 422', async () => {
	acessoRestrito.listarEmpresas.mockRejectedValue(Object.assign(new Error('E-mail ou senha inválidos.'), { status: 401 }));
	const r = await chamar('entrar', { body: { email: 'a@b.com', senha: 'errada' } });
	expect(r).toMatchObject({ statusCode: 401, corpo: { message: 'E-mail ou senha inválidos.' } });
	expect((await chamar('entrar', { body: {} })).statusCode).toBe(422);
});

test('consultar sem chave, com chave inválida ou de outro tipo (Atualizar banco): 401', async () => {
	expect((await chamar('index')).statusCode).toBe(401);
	expect((await chamar('index', { headers: { 'x-chave-monitor': 'abc' } })).statusCode).toBe(401);
	const outra = atualizarBanco._teste.assinar('suporte@xkey.com');
	const r = await chamar('index', { headers: { 'x-chave-monitor': outra } });
	expect(r).toMatchObject({ statusCode: 401, corpo: { codigo: 'chave_invalida' } });
	expect(monitor.montar).not.toHaveBeenCalled();
});

test('a chave do monitor não vale no Atualizar banco', async () => {
	const chave = await entrar();
	expect(atualizarBanco._teste.lerChave({ headers: { 'x-chave-atualizacao': chave }, body: {}, query: {} })).toBeNull();
});

test('consultar com a chave: usa a lista guardada na entrada (sem pedir a senha de novo) e repassa atualizar e filtros', async () => {
	const chave = await entrar();
	acessoRestrito.listarEmpresas.mockClear();
	const r = await chamar('index', { headers: { 'x-chave-monitor': chave }, query: { atualizar: '1', texto: 'exe', situacao: 'OK' } });
	expect(r.statusCode).toBe(200);
	expect(r.corpo).toBe(MONITOR);
	expect(acessoRestrito.listarEmpresas).not.toHaveBeenCalled();
	expect(monitor.montar).toHaveBeenCalledWith(LISTA, { atualizar: true, texto: 'exe', situacao: 'OK', contratada: '' });
});

test('chave válida mas sem a lista na memória (API reiniciada): 401 para entrar de novo', async () => {
	const chave = await entrar();
	acesso._sessoes.clear();
	expect((await chamar('index', { headers: { 'x-chave-monitor': chave } })).statusCode).toBe(401);
});

test('exportar: CSV e XLSX com a chave em ?chave=, filtros repassados; formato inválido 422; sem chave 401', async () => {
	const chave = await entrar();
	const csv = await chamar('exportar', { params: { formato: 'csv' }, query: { chave, texto: 'exe' } });
	expect(csv.statusCode).toBe(200);
	expect(csv.cabecalhos['Content-Type']).toMatch(/text\/csv/);
	expect(csv.cabecalhos['Content-Disposition']).toBe('attachment; filename="monitor_cbs_2026-12-22.csv"');
	expect(csv.corpo.toString('utf8')).toContain('11222333000181;Exemplo;ex;OK');
	expect(monitor.montar).toHaveBeenCalledWith(LISTA, { esperarMs: Infinity, texto: 'exe', situacao: '', contratada: '' });
	const xlsx = await chamar('exportar', { params: { formato: 'XLSX' }, headers: { 'x-chave-monitor': chave } });
	expect(xlsx.cabecalhos['Content-Type']).toMatch(/spreadsheetml/);
	expect(Buffer.isBuffer(xlsx.corpo)).toBe(true);
	expect((await chamar('exportar', { params: { formato: 'pdf' }, query: { chave } })).statusCode).toBe(422);
	expect((await chamar('exportar', { params: { formato: 'csv' } })).statusCode).toBe(401);
});

describe('modo de demonstração', () => {
	const DEMO = { MONITOR_CBS_DEMO: 'S', MULTI_EMPRESA: 'N', DB_PREFIX: 'demo', DB_HOST: '127.0.0.1' };

	test('só vale com banco único local de demonstração e chamada local', () => {
		expect(acesso.modoDemo('127.0.0.1', DEMO)).toBe(true);
		expect(acesso.modoDemo('::ffff:192.168.65.1', DEMO)).toBe(true);
		expect(acesso.modoDemo('200.1.2.3', DEMO)).toBe(false);
		expect(acesso.modoDemo('127.0.0.1', { ...DEMO, MULTI_EMPRESA: 'S' })).toBe(false);
		expect(acesso.modoDemo('127.0.0.1', { ...DEMO, MULTI_EMPRESA: undefined })).toBe(false);
		expect(acesso.modoDemo('127.0.0.1', { ...DEMO, DB_PREFIX: 'engepad' })).toBe(false);
		expect(acesso.modoDemo('127.0.0.1', { ...DEMO, DB_HOST: '10.0.0.5' })).toBe(false);
		expect(acesso.modoDemo('127.0.0.1', { ...DEMO, MONITOR_CBS_DEMO: '' })).toBe(false);
	});

	test('fora do modo, MONITOR_CBS_DEMO=S sozinho não pula a MaestriaTech', async () => {
		const antes = { ...process.env };
		Object.assign(process.env, { MONITOR_CBS_DEMO: 'S', MULTI_EMPRESA: 'S' });
		try {
			await chamar('entrar', { body: { email: 'demo', senha: 'Demo@2026' }, ip: '127.0.0.1' });
			expect(acessoRestrito.listarEmpresas).toHaveBeenCalledWith('demo', 'Demo@2026');
		} finally {
			for (const k of ['MONITOR_CBS_DEMO', 'MULTI_EMPRESA']) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
		}
	});
});
