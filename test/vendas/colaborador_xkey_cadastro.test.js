/*
 * Cadastro de colaborador novo (POST /colaborador, controllers/vendas/colaborador.js) com o usuário da Xkey:
 *  - com "Acesso ao sistema" o usuário da Xkey é obrigatório (422); sem acesso, opcional;
 *  - o usuário precisa estar ligado ao CNPJ na Xkey (422) e não pode ser de outro colaborador (409);
 *  - grava XKEY_USUARIO_ID no INSERT e registra na auditoria; índice único na gravação: 409;
 *  - base sem a coluna: sem exigir (o vínculo fica para depois), mas recusa o id enviado (409);
 *  - sem a permissão 003.02: 403, sem gravar nada.
 * GET /colaborador/xkey_usuarios (lista para o cadastro novo): 403 sem a 003.02; disponivel false sem a coluna.
 * Sem banco: o cadastro, a lista da Xkey e a auditoria simulados.
 */
jest.mock('../../databases/sq_publico', () => ({
	define: jest.fn(() => new Proxy({}, { get: () => jest.fn() })),
	escape: jest.fn((v) => `'${v}'`),
	query: jest.fn(async (sql) => {
		if (/FROM cad_vend WHERE XKEY_USUARIO_ID IS NOT NULL/.test(sql)) return mockVinculos;
		if (/UPDATE cad_vend SET COD_BARRAS/.test(sql)) return [{}];
		throw new Error(`SQL não simulado: ${sql}`);
	}),
}));
const mockVinculos = [];
jest.mock('../../services/vendas/colaborador_cadastro', () => {
	const real = jest.requireActual('../../services/vendas/colaborador_cadastro');
	return {
		...real,
		apelidoEmUso: jest.fn(async () => null),
		documentoEmUso: jest.fn(async () => null),
		vinculosInvalidos: jest.fn(async () => []),
		inserir: jest.fn(async () => 50),
		ler: jest.fn(async (codigo) => ({ codigo, nome: 'ANA LIMA', apelido: 'ANA', acesso: 'S' })),
	};
});
jest.mock('../../services/vendas/colaborador_acesso', () => ({ parametros: jest.fn(async () => ({ expiraSenha: 90 })) }));
jest.mock('../../services/geral/login_xkey', () => ({ usuariosDoCnpj: jest.fn() }));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
}));

const helper = require('../../utils/helper.util');
const cadastro = require('../../services/vendas/colaborador_cadastro');
const loginXkey = require('../../services/geral/login_xkey');
const roteiro = require('../../services/ppcp/roteiro');
const auditoria = require('../../utils/auditoria');
const contexto = require('../../utils/contexto_requisicao');
const colaborador = require('../../controllers/vendas/colaborador');
const acoes = require('../../controllers/vendas/colaborador_acoes');

const EMPRESA = { cnpj: '11222333000181', prefixo: 'alfa' };
const NOVO = {
	nome: 'Ana Lima', apelido: 'ANA', cpf: '529.982.247-25', rg: '123', cep: '01001-000', cidade: 'São Paulo', estado: 'SP',
	telefone: '(11) 3333-4444', tipo: 'V',
};
const USUARIOS = [{ id: 7, nome: 'Maria Souza', email: 'maria@cliente.com.br' }, { id: 8, nome: 'Ana Lima', email: 'ana@cliente.com.br' }];

function pedir(fn, req) {
	return new Promise((ok) => {
		const res = { statusCode: 200, corpo: null };
		res.status = jest.fn((c) => { res.statusCode = c; return res; });
		res.json = jest.fn((j) => { res.corpo = j; return res; });
		res.send = jest.fn((j) => { res.corpo = j; return res; });
		contexto.executar({ empresa: EMPRESA }, async () => {
			await fn({ params: {}, query: {}, body: {}, userId: 1, supervisor: 'S', empresa: EMPRESA, ...req }, res);
			ok(res);
		});
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	mockVinculos.length = 0;
	helper.verificarPermissao.mockResolvedValue(true);
	roteiro.temColuna.mockResolvedValue(true);
	loginXkey.usuariosDoCnpj.mockResolvedValue(USUARIOS);
});

describe('POST /colaborador com o usuário da Xkey', () => {
	test('com acesso ao sistema e sem usuário da Xkey: 422, sem gravar', async () => {
		const res = await pedir(colaborador.create, { body: { ...NOVO, acesso: 'S' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros[0]).toMatch(/Usuário Xkey: obrigatório/);
		expect(cadastro.inserir).not.toHaveBeenCalled();
	});

	test('sem acesso ao sistema: grava sem usuário da Xkey e sem consultar a Xkey', async () => {
		const res = await pedir(colaborador.create, { body: { ...NOVO } });
		expect(res.statusCode).toBe(200);
		expect(cadastro.inserir.mock.calls[0][1]).not.toHaveProperty('XKEY_USUARIO_ID');
		expect(loginXkey.usuariosDoCnpj).not.toHaveBeenCalled();
	});

	test('com acesso e usuário da Xkey do CNPJ: grava XKEY_USUARIO_ID no INSERT e registra na auditoria', async () => {
		const res = await pedir(colaborador.create, { body: { ...NOVO, acesso: 'S', xkey_usuario_id: 8 } });
		expect(res.statusCode).toBe(200);
		expect(loginXkey.usuariosDoCnpj).toHaveBeenCalledWith('11222333000181');
		expect(cadastro.inserir.mock.calls[0][1]).toMatchObject({ XKEY_USUARIO_ID: 8 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			acao: 'I', registroId: 50, depois: expect.objectContaining({ xkey_usuario: 'Ana Lima <ana@cliente.com.br> (id 8)' }),
		}));
	});

	test('usuário fora do CNPJ: 422; já de outro colaborador: 409; id inválido: 422; nada gravado', async () => {
		let res = await pedir(colaborador.create, { body: { ...NOVO, acesso: 'S', xkey_usuario_id: 99 } });
		expect(res.statusCode).toBe(422);
		mockVinculos.push({ codigo: 5, nome: 'MARIA SOUZA', apelido: 'MARIA', xkey: 7 });
		res = await pedir(colaborador.create, { body: { ...NOVO, acesso: 'S', xkey_usuario_id: 7 } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/MARIA \(código 5\)/);
		res = await pedir(colaborador.create, { body: { ...NOVO, acesso: 'S', xkey_usuario_id: 'abc' } });
		expect(res.statusCode).toBe(422);
		expect(cadastro.inserir).not.toHaveBeenCalled();
	});

	test('índice único na gravação (outro cadastro ao mesmo tempo): 409', async () => {
		cadastro.inserir.mockRejectedValueOnce(Object.assign(new Error('x'), { original: { sqlMessage: "Duplicate entry '8' for key 'unq_cad_vend_xkey_usuario'" } }));
		const res = await pedir(colaborador.create, { body: { ...NOVO, acesso: 'S', xkey_usuario_id: 8 } });
		expect(res.statusCode).toBe(409);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('base sem a coluna: não exige (vínculo depois), mas recusa o id enviado com 409', async () => {
		roteiro.temColuna.mockImplementation(async (tabela, coluna) => coluna !== 'XKEY_USUARIO_ID');
		let res = await pedir(colaborador.create, { body: { ...NOVO, acesso: 'S' } });
		expect(res.statusCode).toBe(200);
		res = await pedir(colaborador.create, { body: { ...NOVO, acesso: 'S', xkey_usuario_id: 8 } });
		expect(res.statusCode).toBe(409);
		expect(cadastro.inserir).toHaveBeenCalledTimes(1);
	});

	test('sem a permissão 003.02: 403, sem gravar', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = await pedir(colaborador.create, { supervisor: 'N', body: { ...NOVO, xkey_usuario_id: 8 } });
		expect(res.statusCode).toBe(403);
		expect(cadastro.inserir).not.toHaveBeenCalled();
	});
});

describe('GET /colaborador/xkey_usuarios', () => {
	test('lista os usuários da Xkey do CNPJ com o colaborador já vinculado', async () => {
		mockVinculos.push({ codigo: 5, nome: 'MARIA SOUZA', apelido: 'MARIA', xkey: 7 });
		const res = await pedir(acoes.usuariosXkey, {});
		expect(res.corpo.disponivel).toBe(true);
		expect(res.corpo.usuarios.map((u) => [u.id, u.colaborador && u.colaborador.codigo])).toEqual([[7, 5], [8, null]]);
	});

	test('quem tem a 003.02 sem ser supervisor consulta; sem ela: 403', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => p === '003.02');
		expect((await pedir(acoes.usuariosXkey, { supervisor: 'N' })).statusCode).toBe(200);
		helper.verificarPermissao.mockResolvedValue(false);
		expect((await pedir(acoes.usuariosXkey, { supervisor: 'N' })).statusCode).toBe(403);
	});

	test('sem a coluna: disponivel false, sem consultar a Xkey', async () => {
		roteiro.temColuna.mockResolvedValue(false);
		const res = await pedir(acoes.usuariosXkey, {});
		expect(res.corpo).toMatchObject({ disponivel: false });
		expect(loginXkey.usuariosDoCnpj).not.toHaveBeenCalled();
	});
});
