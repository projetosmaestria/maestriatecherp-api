/*
 * Senha pedida de novo no meio da sessão (services/geral/confirmar_senha.js), sem banco e sem a Xkey: confere pela forma
 * de entrada (usuário e senha, conta Xkey, acesso restrito), nunca responde 401 e para depois de 5 erradas.
 */
jest.mock('../../utils/banco_empresa', () => ({ porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => [{ apelido: 'ANA' }]) }));
jest.mock('../../services/vendas/colaborador_acesso', () => ({ verificarLogin: jest.fn() }));
jest.mock('../../services/geral/acesso_restrito', () => ({ listarEmpresas: jest.fn() }));
jest.mock('../../services/geral/login_xkey', () => ({ conferirXkey: jest.fn() }));

const { confirmar, LIMITE } = require('../../services/geral/confirmar_senha');
const { verificarLogin } = require('../../services/vendas/colaborador_acesso');
const { listarEmpresas } = require('../../services/geral/acesso_restrito');
const { conferirXkey } = require('../../services/geral/login_xkey');

const erroXkey = (status, mensagem = 'x') => Object.assign(new Error(mensagem), { status });
beforeEach(() => jest.clearAllMocks());

test('senha vazia: 422 sem conferir', async () => {
	await expect(confirmar({ userId: 1 }, '')).rejects.toMatchObject({ status: 422 });
	await expect(confirmar({ userId: 1 }, { $ne: 1 })).rejects.toMatchObject({ status: 422 });
	expect(verificarLogin).not.toHaveBeenCalled();
});

test('usuário e senha: confere pelo login; a mensagem do login vai na recusa', async () => {
	verificarLogin.mockResolvedValueOnce({ ok: true, codigo: 2 });
	await expect(confirmar({ userId: 2 }, 'certa')).resolves.toBeUndefined();
	expect(verificarLogin).toHaveBeenCalledWith('ANA', 'certa', 'saxweb');
	verificarLogin.mockResolvedValueOnce({ ok: false, mensagem: 'Usuário bloqueado por 30 minutos.' });
	await expect(confirmar({ userId: 2 }, 'errada')).rejects.toMatchObject({ status: 422, message: 'Usuário bloqueado por 30 minutos.' });
	// Apelido repetido: a senha de outro colaborador não serve
	verificarLogin.mockResolvedValueOnce({ ok: true, codigo: 99 });
	await expect(confirmar({ userId: 2 }, 'de outro')).rejects.toMatchObject({ status: 422 });
});

test('conta MaestriaTech: mesma pessoa; senha errada vira 422 e não 401', async () => {
	const req = { userId: 3, xkey: { id: 50, email: 'ana@exemplo.com' } };
	conferirXkey.mockResolvedValueOnce({ usuario: { id: 50 } });
	await expect(confirmar(req, 'certa')).resolves.toBeUndefined();
	conferirXkey.mockResolvedValueOnce({ usuario: { id: 51 } });
	await expect(confirmar(req, 'outra')).rejects.toMatchObject({ status: 422 });
	conferirXkey.mockRejectedValueOnce(erroXkey(401));
	await expect(confirmar(req, 'errada')).rejects.toMatchObject({ status: 422 });
	expect(verificarLogin).not.toHaveBeenCalled();
});

test('acesso restrito: confere na MaestriaTech com o e-mail da sessão; sem o e-mail pede para entrar de novo', async () => {
	listarEmpresas.mockResolvedValueOnce([]);
	await expect(confirmar({ userId: 1, restrito: true, restritoUsuario: 's@exemplo.com' }, 'certa')).resolves.toBeUndefined();
	expect(listarEmpresas).toHaveBeenCalledWith('s@exemplo.com', 'certa');
	await expect(confirmar({ userId: 1, restrito: true, restritoUsuario: null }, 'x')).rejects.toMatchObject({ status: 409 });
});

test('5 erradas param as tentativas, inclusive ao mesmo tempo; MaestriaTech fora do ar não conta', async () => {
	const req = { userId: 4, xkey: { id: 60, email: 'b@exemplo.com' } };
	conferirXkey.mockRejectedValue(erroXkey(503));
	for (let i = 0; i < LIMITE + 1; i++) await expect(confirmar(req, 'x')).rejects.toMatchObject({ status: 503 });
	conferirXkey.mockClear();
	conferirXkey.mockRejectedValue(erroXkey(401));
	const r = await Promise.all(Array.from({ length: LIMITE + 3 }, () => confirmar(req, 'x').catch((e) => e.status)));
	expect(r.filter((s) => s === 422)).toHaveLength(LIMITE);
	expect(r.filter((s) => s === 429)).toHaveLength(3);
	expect(conferirXkey).toHaveBeenCalledTimes(LIMITE);
});
