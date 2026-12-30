/*
 * Login pelo usuário da Xkey (services/geral/login_xkey.js, POST /auth/xkey e /auth/xkey/empresa em controllers/auth.js)
 * e o vínculo no Cadastro de colaboradores (GET/PUT /colaborador/:id/xkey_usuario em controllers/vendas/colaborador_acoes.js).
 *  - a Xkey confere o e-mail e a senha e devolve os CNPJs; em cada banco, o colaborador com cad_vend.XKEY_USUARIO_ID;
 *  - uma empresa: entra direto (token com a empresa); várias: escolha com chave de 10 minutos; nenhuma: sem_vinculo;
 *  - colaborador bloqueado, inativo ou sem acesso ao sistema não entra; servidor próprio fica de fora; sem a coluna vale como sem vínculo;
 *  - vínculo: consulta com a 003.02 e alteração só do supervisor ou acesso restrito (403), usuário fora do CNPJ (422), já ligado a outro colaborador (409), auditoria.
 * Sem banco: node-fetch, a localização da empresa, o banco publico e a auditoria simulados.
 */
jest.mock('node-fetch', () => jest.fn());
jest.mock('../../services/geral/empresa_cnpj', () => {
	const real = jest.requireActual('../../services/geral/empresa_cnpj');
	return { ...real, localizar: jest.fn(), servidorDaEmpresa: jest.fn((e) => ({ host: e.ip || '10.0.0.1', port: 3306 })) };
});
// Bancos simulados por prefixo: cad_vend de cada empresa
const mockBancos = {};
const mockExecutados = [];
jest.mock('../../controllers/vendas/colaborador', () => ({ mensagemPermissao: jest.fn(() => 'Sem permissão.') }));
jest.mock('../../databases/sq_publico', () => ({
	// models carregados pelas dependências do controller: só a definição, sem uso
	define: jest.fn(() => new Proxy({}, { get: () => jest.fn() })),
	query: jest.fn(async (sql, opcoes = {}) => {
		const contexto = require('../../utils/contexto_requisicao').atual();
		const prefixo = contexto && contexto.empresa && contexto.empresa.prefixo;
		const banco = mockBancos[prefixo];
		if (!banco) throw new Error(`banco ${prefixo} não simulado`);
		const r = opcoes.replacements || {};
		if (/XKEY_USUARIO_ID = :id/.test(sql)) {
			if (banco.semColuna) throw Object.assign(new Error("Unknown column 'XKEY_USUARIO_ID' in 'where clause'"), {});
			return banco.cad_vend.filter((c) => c.xkey === r.id).map((c) => ({ codigo: c.codigo, nome: c.nome, apelido: c.apelido, bloqueado: c.bloqueado, ativo: c.ativo || 'S', acesso: c.acesso || 'S' }));
		}
		if (/FROM cad_vend WHERE XKEY_USUARIO_ID IS NOT NULL/.test(sql)) {
			return banco.cad_vend.filter((c) => c.xkey).map((c) => ({ codigo: c.codigo, nome: c.nome, apelido: c.apelido, xkey: c.xkey }));
		}
		if (/FROM cad_vend WHERE CODIGO = :codigo/.test(sql)) {
			return banco.cad_vend.filter((c) => c.codigo === r.codigo).map((c) => ({ codigo: c.codigo, nome: c.nome, apelido: c.apelido, supervisor: 'N', bloqueado: c.bloqueado, cpf: '', tipo_acesso: c.tipo_acesso || null, valido_ate: null }));
		}
		if (/UPDATE cad_vend SET XKEY_USUARIO_ID/.test(sql)) {
			mockExecutados.push({ sql, r });
			if (r.novo && banco.cad_vend.some((c) => c.xkey === r.novo && c.codigo !== r.codigo)) throw new Error("Duplicate entry '7' for key 'unq_cad_vend_xkey_usuario'");
			banco.cad_vend.find((c) => c.codigo === r.codigo).xkey = r.novo;
			return [{}];
		}
		throw new Error(`SQL não simulado: ${sql}`);
	}),
}));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));

const fetch = require('node-fetch');
const jwt = require('jsonwebtoken');
const empresas = require('../../services/geral/empresa_cnpj');
const Colaborador = require('../../models/vendas/colaborador');
const roteiro = require('../../services/ppcp/roteiro');
const auditoria = require('../../utils/auditoria');
const helper = require('../../utils/helper.util');
const contexto = require('../../utils/contexto_requisicao');
const loginXkey = require('../../services/geral/login_xkey');
const auth = require('../../controllers/auth');
const acoes = require('../../controllers/vendas/colaborador_acoes');

const respostaXkey = (status, corpo) => ({ status, ok: status >= 200 && status < 300, json: async () => corpo, text: async () => JSON.stringify(corpo) });
function respostaExpress() {
	const res = { statusCode: 200, corpo: null };
	res.status = jest.fn((c) => { res.statusCode = c; return res; });
	res.json = jest.fn((j) => { res.corpo = j; return res; });
	res.type = jest.fn(() => res);
	res.send = jest.fn((t) => { res.corpo = JSON.parse(t); return res; });
	return res;
}

const EMPRESAS = {
	11222333000181: { cnpj: '11222333000181', prefixo: 'alfa', ip: '10.0.0.1', tokenApi: 'tok-alfa', urlApi: null },
	11444777000161: { cnpj: '11444777000161', prefixo: 'alfa', ip: '10.0.0.1', tokenApi: 'tok-alfa', urlApi: null }, // filial no mesmo banco
	33000167000101: { cnpj: '33000167000101', prefixo: 'beta', ip: '10.0.0.2', tokenApi: 'tok-beta', urlApi: null },
	60746948000112: { cnpj: '60746948000112', prefixo: 'gama', ip: '10.0.0.3', tokenApi: 'tok-gama', urlApi: 'https://api.cliente.com.br' },
};
const XKEY_LOGIN = (empresasDoUsuario) => respostaXkey(200, {
	login: 'success', usuario: { id: 7, nome: 'Maria Souza', email: 'maria@cliente.com.br' },
	empresas: empresasDoUsuario.map((cnpj) => ({ cnpj, unidade: `Unidade ${cnpj.slice(0, 2)}`, servidor_proprio: !!EMPRESAS[cnpj].urlApi })),
});
const USUARIOS_XKEY = respostaXkey(200, { usuarios: [{ id: 7, nome: 'Maria Souza', email: 'maria@cliente.com.br' }, { id: 8, nome: 'João Lima', email: 'joao@cliente.com.br' }] });

beforeEach(() => {
	jest.clearAllMocks();
	mockExecutados.length = 0;
	process.env.SECRET = 'segredo-de-teste';
	delete process.env.MAESTRIA_LOGIN_URL;
	delete process.env.MAESTRIA_USUARIOS_URL;
	delete process.env.MAESTRIA_EMPRESA_URL;
	delete process.env.MAESTRIA_EMPRESA_ID;
	delete process.env.XKEY_LOGIN_URL;
	delete process.env.XKEY_USUARIOS_URL;
	process.env.XKEY_EMPRESA_URL = 'https://app.maestriatech.com.br/maestriaerp_app/banco';
	mockBancos.alfa = { cad_vend: [{ codigo: 5, nome: 'MARIA SOUZA', apelido: 'MARIA', bloqueado: 'N', xkey: 7 }, { codigo: 6, nome: 'JOAO', apelido: 'JOAO', bloqueado: 'N', xkey: null }] };
	mockBancos.beta = { cad_vend: [{ codigo: 9, nome: 'MARIA', apelido: 'MSOUZA', bloqueado: 'N', xkey: 7 }] };
	mockBancos.gama = { cad_vend: [] };
	empresas.localizar.mockImplementation(async (cnpj) => {
		const e = EMPRESAS[empresas.normalizarCnpj(cnpj)];
		if (!e) throw Object.assign(new Error('Empresa não encontrada.'), { status: 404 });
		return e;
	});
	Colaborador.findOne.mockImplementation(async ({ where }) => ({ codigo: where.codigo, pag_inicial: 0, dataValues: { codigo: where.codigo, apelido: 'MARIA', supervisor: 'N', senha: 'hash' } }));
	roteiro.temColuna.mockResolvedValue(true);
	helper.verificarPermissao.mockResolvedValue(true);
});

describe('conferência na MaestriaTech', () => {
	test('URL: login e usuarios usam app.maestriatech.com.br/maestriaerp_app (ignora xkeysti.com.br); MAESTRIA_LOGIN_URL tem prioridade', () => {
		expect(loginXkey.urlXkey('login', 'XKEY_LOGIN_URL')).toBe('https://app.maestriatech.com.br/maestriaerp_app/login');
		expect(loginXkey.urlXkey('usuarios', 'XKEY_USUARIOS_URL')).toBe('https://app.maestriatech.com.br/maestriaerp_app/usuarios');
		process.env.XKEY_LOGIN_URL = 'https://app.xkeysti.com.br/v2/saxweb_app/login';
		expect(loginXkey.urlXkey('login', 'XKEY_LOGIN_URL')).toBe('https://app.maestriatech.com.br/maestriaerp_app/login');
		process.env.MAESTRIA_LOGIN_URL = 'http://localhost/maestriatech/maestriaerp_app/login';
		expect(loginXkey.urlXkey('login', 'XKEY_LOGIN_URL')).toBe('http://localhost/maestriatech/maestriaerp_app/login');
	});

	test('envia e-mail e senha; devolve o usuário e os CNPJs válidos sem repetir', async () => {
		fetch.mockResolvedValue(respostaXkey(200, { login: 'success', usuario: { id: '7', nome: 'Maria', email: 'maria@x.com' },
			empresas: [{ cnpj: '11.222.333/0001-81', unidade: 'Alfa' }, { cnpj: '11222333000181', unidade: 'Repetida' }, { cnpj: '123' }] }));
		const r = await loginXkey.conferirXkey(' maria@x.com ', 'segredo');
		expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ email: 'maria@x.com', password: 'segredo' });
		expect(r).toEqual({ usuario: { id: 7, nome: 'Maria', email: 'maria@x.com' }, empresas: [{ cnpj: '11222333000181', nome: 'Alfa', servidor_proprio: false }] });
	});

	test('senha errada: 401 (HTTP 401 ou HTTP 200 login failure); tentativas demais: 429; fora do ar ou resposta estranha: 503; em branco não consulta', async () => {
		fetch.mockResolvedValue(respostaXkey(401, { login: 'failure', msg: 'E-mail ou senha inválidos.' }));
		await expect(loginXkey.conferirXkey('a@b.com', 'x')).rejects.toMatchObject({ status: 401, message: 'E-mail ou senha inválidos.' });
		fetch.mockResolvedValue(respostaXkey(200, { login: 'failure' }));
		await expect(loginXkey.conferirXkey('a@b.com', 'x')).rejects.toMatchObject({ status: 401, message: 'E-mail ou senha inválidos.' });
		fetch.mockResolvedValue(respostaXkey(429, { msg: 'Muitas tentativas com senha errada.' }));
		await expect(loginXkey.conferirXkey('a@b.com', 'x')).rejects.toMatchObject({ status: 429 });
		fetch.mockRejectedValue(new Error('ECONNREFUSED'));
		await expect(loginXkey.conferirXkey('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
		fetch.mockResolvedValue(respostaXkey(200, { login: 'success', usuario: { id: 0 }, empresas: [] }));
		await expect(loginXkey.conferirXkey('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
		fetch.mockClear();
		await expect(loginXkey.conferirXkey('', '')).rejects.toMatchObject({ status: 401 });
		expect(fetch).not.toHaveBeenCalled();
	});
});

describe('POST /auth/xkey', () => {
	test('uma empresa: entra direto com o colaborador vinculado, token com a empresa e o usuário da Xkey', async () => {
		fetch.mockResolvedValue(XKEY_LOGIN(['11222333000181', '11444777000161']));
		const res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'x' } }, res);
		expect(res.corpo).toMatchObject({ auth: true, empresa: { cnpj: '11222333000181', prefixo: 'alfa' }, xkey: { id: 7, email: 'maria@cliente.com.br' }, empresa_nome: 'Unidade 11' });
		expect(Colaborador.findOne).toHaveBeenCalledWith({ where: { codigo: 5 } });
		const token = jwt.verify(res.corpo.token, process.env.SECRET);
		expect(token).toMatchObject({ codigo: 5, empresa: { cnpj: '11222333000181', prefixo: 'alfa' }, xkey: { id: 7 } });
		expect(token.senha).toBeUndefined();
		// a filial no mesmo banco não foi consultada de novo
		expect(require('../../databases/sq_publico').query.mock.calls.filter(([sql]) => /XKEY_USUARIO_ID = :id/.test(sql))).toHaveLength(1);
	});

	test('várias empresas: pede a escolha com chave; /auth/xkey/empresa entra na escolhida e recusa outra ou chave vencida', async () => {
		fetch.mockResolvedValue(XKEY_LOGIN(['11222333000181', '33000167000101']));
		let res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'x' } }, res);
		expect(res.corpo).toMatchObject({ auth: false, escolher: true });
		expect(res.corpo.empresas.map((e) => [e.cnpj, e.colaborador])).toEqual([['11222333000181', 'MARIA'], ['33000167000101', 'MSOUZA']]);
		const { chave } = res.corpo;

		res = respostaExpress();
		await auth.xkeyEmpresa({ body: { chave, cnpj: '33.000.167/0001-01' } }, res);
		expect(res.corpo).toMatchObject({ auth: true, empresa: { cnpj: '33000167000101', prefixo: 'beta' } });
		expect(Colaborador.findOne).toHaveBeenLastCalledWith({ where: { codigo: 9 } });

		res = respostaExpress();
		await auth.xkeyEmpresa({ body: { chave, cnpj: '11444777000161' } }, res);
		expect(res.statusCode).toBe(403);

		res = respostaExpress();
		await auth.xkeyEmpresa({ body: { chave: jwt.sign({ tipo: 'escolha_xkey', xkey: { id: 7 }, cnpjs: ['33000167000101'] }, process.env.SECRET, { expiresIn: -10 }), cnpj: '33000167000101' } }, res);
		expect(res.statusCode).toBe(401);
		res = respostaExpress();
		await auth.xkeyEmpresa({ body: { chave: jwt.sign({ codigo: 1 }, process.env.SECRET), cnpj: '33000167000101' } }, res);
		expect(res.statusCode).toBe(401);
	});

	test('o vínculo tirado entre a escolha e a entrada: 403 sem_vinculo', async () => {
		fetch.mockResolvedValue(XKEY_LOGIN(['11222333000181', '33000167000101']));
		let res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'x' } }, res);
		const { chave } = res.corpo;
		mockBancos.beta.cad_vend[0].xkey = null;
		res = respostaExpress();
		await auth.xkeyEmpresa({ body: { chave, cnpj: '33000167000101' } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ auth: false, sem_vinculo: true });
		mockBancos.alfa.cad_vend[0].bloqueado = 'S';
		res = respostaExpress();
		await auth.xkeyEmpresa({ body: { chave, cnpj: '11222333000181' } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.mensagem).toMatch(/bloqueado/);
	});

	test('colaborador inativo ou sem acesso ao sistema: não entra (as mesmas condições do login por usuário e senha)', async () => {
		for (const [campo, valor] of [['ativo', 'N'], ['acesso', 'N']]) {
			mockBancos.alfa.cad_vend[0] = { ...mockBancos.alfa.cad_vend[0], ativo: 'S', acesso: 'S', [campo]: valor };
			fetch.mockResolvedValue(XKEY_LOGIN(['11222333000181']));
			const res = respostaExpress();
			await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'x' } }, res);
			expect(res.corpo).toMatchObject({ auth: false, sem_vinculo: true, bloqueado: true });
			expect(res.corpo.mensagem).toMatch(/inativo ou sem acesso/);
		}
	});

	test('sem vínculo, só bloqueado, sem a coluna ou só servidor próprio: auth false com sem_vinculo (o front oferece usuário e senha)', async () => {
		mockBancos.alfa.cad_vend[0].xkey = null;
		fetch.mockResolvedValue(XKEY_LOGIN(['11222333000181']));
		let res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'x' } }, res);
		expect(res.corpo).toMatchObject({ auth: false, sem_vinculo: true, bloqueado: false });

		mockBancos.alfa.cad_vend[0].xkey = 7;
		mockBancos.alfa.cad_vend[0].bloqueado = 'S';
		res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'x' } }, res);
		expect(res.corpo).toMatchObject({ auth: false, sem_vinculo: true, bloqueado: true });
		expect(res.corpo.mensagem).toMatch(/bloqueado/);

		mockBancos.alfa.semColuna = true;
		res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'x' } }, res);
		expect(res.corpo).toMatchObject({ auth: false, sem_vinculo: true });

		// servidor próprio: o banco dele não é consultado (gama não tem o cad_vend simulado com vínculo)
		const sq = require('../../databases/sq_publico');
		sq.query.mockClear();
		fetch.mockResolvedValue(XKEY_LOGIN(['60746948000112']));
		res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'x' } }, res);
		expect(res.corpo).toMatchObject({ auth: false, sem_vinculo: true });
		expect(sq.query).not.toHaveBeenCalled();
	});

	test('usuário da equipe Xkey (acesso restrito no saxwebv2): 403 com o aviso do botão, sem consultar banco nem API do cliente', async () => {
		fetch.mockResolvedValue(respostaXkey(200, { login: 'success', restrito: true, usuario: { id: 1, nome: 'Suporte', email: 'suporte@xkeysti.com.br' }, empresas: [] }));
		const res = respostaExpress();
		await auth.xkey({ body: { email: 'suporte@xkeysti.com.br', senha: 'x' } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ auth: false, restrito: true });
		expect(res.corpo.mensagem).toMatch(/Acesso restrito/);
		expect(empresas.localizar).not.toHaveBeenCalled();
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test('senha errada na Xkey: 401 sem consultar banco nenhum', async () => {
		fetch.mockResolvedValue(respostaXkey(401, { login: 'failure', msg: 'E-mail ou senha inválidos.' }));
		const res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'errada' } }, res);
		expect(res.statusCode).toBe(401);
		expect(res.corpo).toMatchObject({ auth: false, mensagem: 'E-mail ou senha inválidos.' });
		expect(empresas.localizar).not.toHaveBeenCalled();
	});
});

describe('servidor próprio (url_node): a API do cliente confere o vínculo e faz o login', () => {
	const API_GAMA = 'https://api.cliente.com.br';
	// Xkey: login; API do cliente: /auth/xkey e /auth/xkey/empresa
	function rotas({ cliente, clienteEmpresa, empresasXkey = ['11222333000181', '60746948000112'] }) {
		fetch.mockImplementation(async (url, opcoes) => {
			const corpo = JSON.parse(opcoes.body);
			if (url.endsWith('/maestriaerp_app/login')) return XKEY_LOGIN(empresasXkey);
			if (url === `${API_GAMA}/auth/xkey`) return cliente(corpo);
			if (url === `${API_GAMA}/auth/xkey/empresa`) return clienteEmpresa(corpo);
			throw new Error(`URL inesperada ${url}`);
		});
	}
	const LOGIN_GAMA = { auth: true, token: 'jwt-do-cliente', usuario: { codigo: 3, apelido: 'MARIA.G' }, empresa: { cnpj: '60746948000112', prefixo: 'gama' }, xkey: { id: 7 } };

	test('local e servidor próprio: escolha com as duas; a do cliente entra com api e token_api; o cliente recebe só os CNPJs dele', async () => {
		const pedidos = [];
		rotas({ cliente: async (corpo) => { pedidos.push(corpo); return respostaXkey(200, LOGIN_GAMA); } });
		let res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'segredo' } }, res);
		expect(pedidos).toEqual([{ email: 'maria@cliente.com.br', senha: 'segredo', remoto: true, cnpjs: ['60746948000112'] }]);
		expect(res.corpo).toMatchObject({ escolher: true });
		expect(res.corpo.empresas.map((e) => [e.cnpj, e.colaborador])).toEqual([['11222333000181', 'MARIA'], ['60746948000112', 'MARIA.G']]);
		const { chave } = res.corpo;

		res = respostaExpress();
		await auth.xkeyEmpresa({ body: { chave, cnpj: '60746948000112' } }, res);
		expect(res.corpo).toMatchObject({ auth: true, token: 'jwt-do-cliente', api: 'https://api.cliente.com.br', token_api: 'tok-gama', empresa_nome: 'Unidade 60' });
		expect(res.corpo.status).toBeUndefined();

		res = respostaExpress();
		await auth.xkeyEmpresa({ body: { chave, cnpj: '11222333000181' } }, res);
		expect(res.corpo).toMatchObject({ auth: true, empresa: { cnpj: '11222333000181', prefixo: 'alfa' } });
	});

	test('só a do cliente, com escolha lá: a escolha vem para cá e a entrada vai à API do cliente com a chave dela', async () => {
		mockBancos.alfa.cad_vend[0].xkey = null;
		const escolhaCliente = { auth: false, escolher: true, chave: 'chave-do-cliente', empresas: [{ cnpj: '60746948000112', nome: 'Gama Matriz', colaborador: 'MARIA.G' }, { cnpj: '33000167000101', nome: 'Gama Filial', colaborador: 'MG' }] };
		const recebido = [];
		rotas({
			cliente: async () => respostaXkey(200, escolhaCliente),
			clienteEmpresa: async (corpo) => { recebido.push(corpo); return respostaXkey(200, { ...LOGIN_GAMA, empresa: { cnpj: corpo.cnpj, prefixo: 'gama' } }); },
		});
		let res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'segredo' } }, res);
		expect(res.corpo.empresas.map((e) => e.nome)).toEqual(['Gama Filial', 'Gama Matriz']);
		const { chave } = res.corpo;
		res = respostaExpress();
		await auth.xkeyEmpresa({ body: { chave, cnpj: '33000167000101' } }, res);
		expect(recebido.pop()).toEqual({ chave: 'chave-do-cliente', cnpj: '33000167000101' });
		// a filial sem url_node na Xkey usa o endereço da API do cliente que respondeu
		expect(res.corpo).toMatchObject({ auth: true, api: 'https://api.cliente.com.br/' });
	});

	test('contador: a escolha e o login direto dizem em quais empresas o acesso é de contador, sem ir no token; API antiga do cliente conta como não', async () => {
		mockBancos.alfa.cad_vend[0].tipo_acesso = 'CONTADOR';
		for (const [contador, esperado] of [[true, true], [undefined, false]]) {
			rotas({ cliente: async () => respostaXkey(200, { ...LOGIN_GAMA, contador }) });
			const res = respostaExpress();
			await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'segredo' } }, res);
			expect(res.corpo.empresas.map((e) => [e.cnpj, e.contador])).toEqual([['11222333000181', true], ['60746948000112', esperado]]);
		}
		rotas({ cliente: async () => respostaXkey(200, { auth: false, sem_vinculo: true }) });
		const res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'segredo' } }, res);
		expect(res.corpo).toMatchObject({ auth: true, contador: true });
		expect(jwt.verify(res.corpo.token, process.env.SECRET).contador).toBeUndefined();
	});

	test('só a do cliente com uma empresa: entra direto com a resposta do cliente', async () => {
		mockBancos.alfa.cad_vend[0].xkey = null;
		rotas({ cliente: async () => respostaXkey(200, LOGIN_GAMA) });
		const res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'segredo' } }, res);
		expect(res.corpo).toMatchObject({ auth: true, token: 'jwt-do-cliente', api: 'https://api.cliente.com.br', token_api: 'tok-gama' });
	});

	test('API do cliente fora do ar ou sem vínculo lá: fica só o que é daqui', async () => {
		rotas({ cliente: async () => { throw new Error('ECONNREFUSED'); } });
		let res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'segredo' } }, res);
		expect(res.corpo).toMatchObject({ auth: true, empresa: { cnpj: '11222333000181' } });
		mockBancos.alfa.cad_vend[0].xkey = null;
		rotas({ cliente: async () => respostaXkey(200, { auth: false, sem_vinculo: true, bloqueado: true }) });
		res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'segredo' } }, res);
		expect(res.corpo).toMatchObject({ auth: false, sem_vinculo: true, bloqueado: true });
	});

	test('só a do cliente e a API dele fora do ar (ex.: túnel do ngrok desligado, 404 em HTML): 503 servidor fora do ar, não sem vínculo', async () => {
		mockBancos.alfa.cad_vend[0].xkey = null;
		const paginaNgrok = { ok: false, status: 404, headers: { get: () => 'text/html' }, json: async () => { throw new Error('não é JSON'); }, text: async () => '<html>ERR_NGROK_3200</html>' };
		for (const cliente of [async () => { throw new Error('ECONNREFUSED'); }, async () => paginaNgrok]) {
			rotas({ cliente });
			const res = respostaExpress();
			await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'segredo' } }, res);
			expect(res.statusCode).toBe(503);
			expect(res.corpo).toMatchObject({ auth: false, fora_do_ar: true });
			expect(res.corpo.sem_vinculo).toBeUndefined();
			expect(res.corpo.mensagem).toMatch(/fora do ar ou sem acesso/);
		}
	});

	test('do lado do cliente (remoto): a empresa com url_node é daqui, só os CNPJs pedidos, sem chamar outra API', async () => {
		mockBancos.gama.cad_vend = [{ codigo: 3, nome: 'MARIA G', apelido: 'MARIA.G', bloqueado: 'N', xkey: 7 }];
		rotas({ cliente: async () => { throw new Error('não deveria chamar a API do cliente'); } });
		const res = respostaExpress();
		await auth.xkey({ body: { email: 'maria@cliente.com.br', senha: 'segredo', remoto: true, cnpjs: ['60746948000112'] } }, res);
		expect(res.corpo).toMatchObject({ auth: true, empresa: { cnpj: '60746948000112', prefixo: 'gama' } });
		expect(Colaborador.findOne).toHaveBeenCalledWith({ where: { codigo: 3 } });
	});
});

describe('vínculo no Cadastro de colaboradores', () => {
	const EMPRESA_REQ = { cnpj: '11222333000181', prefixo: 'alfa', ip: '10.0.0.1' };
	const pedir = (fn, req) => new Promise((ok) => {
		const res = respostaExpress();
		contexto.executar({ empresa: EMPRESA_REQ }, async () => {
			await fn({ params: {}, body: {}, supervisor: 'S', empresa: EMPRESA_REQ, ...req }, res);
			ok(res);
		});
	});

	test('com a 003.02 mas sem ser supervisor: consulta, mas não vincula, não troca nem tira o vínculo (403, sem gravar nem auditar)', async () => {
		fetch.mockResolvedValue(USUARIOS_XKEY);
		expect((await pedir(acoes.lerXkeyUsuario, { params: { id: '5' }, supervisor: 'N' })).statusCode).toBe(200);
		for (const [id, novo] of [['6', 8], ['5', 8], ['5', null]]) {
			const res = await pedir(acoes.gravarXkeyUsuario, { params: { id }, supervisor: 'N', body: { xkey_usuario_id: novo } });
			expect(res.statusCode).toBe(403);
			expect(res.corpo.message).toMatch(/Somente um supervisor/);
		}
		expect(mockExecutados).toHaveLength(0);
		expect(mockBancos.alfa.cad_vend.map((c) => c.xkey)).toEqual([7, null]);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('sem a permissão 003.02 (nem supervisor nem acesso restrito): 403 para ler e gravar, sem gravar nada', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		expect((await pedir(acoes.lerXkeyUsuario, { params: { id: '6' }, supervisor: 'N' })).statusCode).toBe(403);
		expect((await pedir(acoes.gravarXkeyUsuario, { params: { id: '6' }, supervisor: 'N', body: { xkey_usuario_id: 8 } })).statusCode).toBe(403);
		expect(mockExecutados).toHaveLength(0);
	});

	test('lê o vínculo atual e os usuários da Xkey do CNPJ (com o token da empresa) e quem já está vinculado', async () => {
		fetch.mockResolvedValue(USUARIOS_XKEY);
		const res = await pedir(acoes.lerXkeyUsuario, { params: { id: '5' } });
		expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ cnpj: '11222333000181', token: 'tok-alfa' });
		expect(res.corpo.disponivel).toBe(true);
		expect(res.corpo.vinculo).toMatchObject({ id: 7, email: 'maria@cliente.com.br' });
		expect(res.corpo.usuarios.map((u) => [u.id, u.colaborador && u.colaborador.codigo])).toEqual([[7, 5], [8, null]]);
	});

	test('vincula com auditoria; usuário fora do CNPJ: 422; já ligado a outro colaborador: 409; id inválido: 422', async () => {
		fetch.mockResolvedValue(USUARIOS_XKEY);
		let res = await pedir(acoes.gravarXkeyUsuario, { params: { id: '6' }, body: { xkey_usuario_id: 8 } });
		expect(res.statusCode).toBe(200);
		expect(mockBancos.alfa.cad_vend[1].xkey).toBe(8);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'cad_vend', registroId: 6, acao: 'A', depois: { xkey_usuario: 'João Lima <joao@cliente.com.br> (id 8)' }, rotulos: { xkey_usuario: 'Usuário MaestriaTech' },
		}));

		res = await pedir(acoes.gravarXkeyUsuario, { params: { id: '6' }, body: { xkey_usuario_id: 99 } });
		expect(res.statusCode).toBe(422);
		res = await pedir(acoes.gravarXkeyUsuario, { params: { id: '6' }, body: { xkey_usuario_id: 7 } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/MARIA \(código 5\)/);
		res = await pedir(acoes.gravarXkeyUsuario, { params: { id: '6' }, body: { xkey_usuario_id: 'abc' } });
		expect(res.statusCode).toBe(422);
		expect(mockBancos.alfa.cad_vend[1].xkey).toBe(8);
	});

	test('tira o vínculo sem consultar a Xkey, com auditoria; sem a coluna: aviso na leitura e 409 na gravação', async () => {
		let res = await pedir(acoes.gravarXkeyUsuario, { params: { id: '5' }, body: { xkey_usuario_id: null } });
		expect(res.statusCode).toBe(200);
		expect(mockBancos.alfa.cad_vend[0].xkey).toBe(null);
		expect(fetch).not.toHaveBeenCalled();
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ antes: { xkey_usuario: 'id 7' }, depois: { xkey_usuario: '' } }));

		roteiro.temColuna.mockResolvedValue(false);
		res = await pedir(acoes.lerXkeyUsuario, { params: { id: '5' } });
		expect(res.corpo).toMatchObject({ disponivel: false });
		res = await pedir(acoes.gravarXkeyUsuario, { params: { id: '5' }, body: { xkey_usuario_id: 8 } });
		expect(res.statusCode).toBe(409);
	});

	test('colaborador inexistente: 404', async () => {
		expect((await pedir(acoes.gravarXkeyUsuario, { params: { id: '999' }, body: { xkey_usuario_id: 8 } })).statusCode).toBe(404);
	});
});
