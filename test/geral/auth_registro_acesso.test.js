/*
 * POST /auth/registro_acesso: a entrada no SAX Web (login ou troca de empresa) no log do sistema (xlog.log).
 */
jest.mock('../../databases/principal', () => ({ query: jest.fn() }));
jest.mock('../../models/vendas/permissoes', () => ({ findAll: jest.fn(), findOne: jest.fn() }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/geral/pag_ini_usuario', () => ({ findOne: jest.fn() }));
jest.mock('../../models/parametro/empresa', () => ({ findAll: jest.fn() }));
jest.mock('../../models/geral/log_alteracao', () => ({ create: jest.fn(async () => ({})) }));
jest.mock('../../models/geral/log_sistema', () => ({ create: jest.fn(async () => ({})) }));
jest.mock('../../services/vendas/colaborador_acesso', () => ({}));
jest.mock('../../services/geral/acesso_restrito', () => ({}));
jest.mock('../../services/geral/preferencias_usuario', () => ({}));
jest.mock('../../services/geral/login_xkey', () => ({}));

const Colaborador = require('../../models/vendas/colaborador');
const LogAlteracao = require('../../models/geral/log_alteracao');
const LogSistema = require('../../models/geral/log_sistema');
const auth = require('../../controllers/auth');

const criarRes = () => { const res = { corpo: null }; res.json = jest.fn((c) => { res.corpo = c; return res; }); return res; };
const pedido = (extra = {}) => ({ userId: 3, restrito: false, body: {}, ip: '10.0.0.9', headers: { 'x-forwarded-for': '200.10.20.30' }, ...extra });
const gravado = () => LogSistema.create.mock.calls[0][0];

beforeEach(() => {
	jest.clearAllMocks();
	Colaborador.findOne.mockResolvedValue({ apelido: 'MARINA', nome: 'Marina Alves' });
});

test('login: usuário, IP de quem entrou, data e hora, sem tocar no log de alterações', async () => {
	const res = criarRes();
	await auth.registrarAcesso(pedido(), res);
	expect(res.corpo).toEqual({ ok: true });
	expect(gravado()).toMatchObject({ apelido: 'MARINA', computador: 'SAXWEB 200.10.20.30', acao: '5', historico: 'ACESSO AO SISTEMA PELO MaestriaTech' });
	expect(gravado().data).toMatch(/^\d{4}-\d\d-\d\d$/);
	expect(gravado().hora).toMatch(/^\d\d:\d\d:\d\d$/);
	expect(LogAlteracao.create).not.toHaveBeenCalled();
});

test('troca de empresa: diz que foi troca e ignora o nome da empresa anterior, se vier', async () => {
	await auth.registrarAcesso(pedido({ body: { troca: true, empresa: 'Aurora', de: 'Aurora' } }), criarRes());
	expect(gravado().historico).toBe('ACESSO AO SISTEMA PELO MaestriaTech (TROCA DE EMPRESA)');
});

test('troca só com o valor true', async () => {
	await auth.registrarAcesso(pedido({ body: { troca: 'texto' } }), criarRes());
	expect(gravado().historico).toBe('ACESSO AO SISTEMA PELO MaestriaTech');
});

test('Acesso restrito: grava o e-mail de quem entrou e não conta como acesso do colaborador de referência', async () => {
	await auth.registrarAcesso(pedido({ userId: 1, restrito: true, restritoUsuario: 'equipe@exemplo.com', body: { troca: true } }), criarRes());
	expect(gravado()).toMatchObject({
		apelido: 'ACESSO RESTRITO', computador: 'SAXWEB 200.10.20.30',
		historico: 'ACESSO AO SISTEMA PELO MaestriaTech (TROCA DE EMPRESA) - Acesso restrito: equipe@exemplo.com',
	});
	expect(Colaborador.findOne).not.toHaveBeenCalled();
});

test('falha ao gravar o log não vira erro no login', async () => {
	const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
	LogSistema.create.mockRejectedValueOnce(new Error('banco fora do ar'));
	const res = criarRes();
	await auth.registrarAcesso(pedido(), res);
	expect(res.corpo).toEqual({ ok: true });
	erro.mockRestore();
});
