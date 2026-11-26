const jwt = require('jsonwebtoken');

jest.mock('../../databases/principal', () => ({ query: jest.fn() }));
jest.mock('../../models/vendas/permissoes', () => ({ findAll: jest.fn(), findOne: jest.fn() }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/geral/pag_ini_usuario', () => ({ findOne: jest.fn() }));
jest.mock('../../models/parametro/empresa', () => ({ findAll: jest.fn() }));
jest.mock('../../models/geral/log_alteracao', () => ({ create: jest.fn(async () => ({})) }));
jest.mock('../../models/geral/log_sistema', () => ({ create: jest.fn(async () => ({})) }));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn() }));
jest.mock('../../services/vendas/colaborador_acesso', () => ({ verificarLogin: jest.fn(), conferirUsuarioWindows: jest.fn(), trocarPropriaSenha: jest.fn() }));
jest.mock('../../services/geral/acesso_restrito', () => ({ listarEmpresas: jest.fn() }));
jest.mock('../../services/geral/preferencias_usuario', () => ({ tamanhoFonte: jest.fn(async () => ({ tamanho: 'medio' })) }));
jest.mock('../../services/geral/login_xkey', () => ({}));
jest.mock('../../utils/banco_empresa', () => ({
	multiEmpresa: () => false,
	config: () => undefined,
	prefixo: () => 'teste',
	banco: (s) => `teste_${s}`,
}));

const Colaborador = require('../../models/vendas/colaborador');
const PagIniUsuario = require('../../models/geral/pag_ini_usuario');
const LogAlteracao = require('../../models/geral/log_alteracao');
const LogSistema = require('../../models/geral/log_sistema');
const xlog = require('../../databases/sq_xlog');
const auth = require('../../controllers/auth');
const auditoria = require('../../utils/auditoria');
const logAlteracaoCtrl = require('../../controllers/geral/log_alteracao');
const contexto = require('../../utils/contexto_requisicao');

function criarColab(dados) {
	const dataValues = { ...dados };
	return {
		...dataValues,
		dataValues,
		get: (campo) => (campo ? dataValues[campo] : { ...dataValues }),
	};
}

function criarRes() {
	const res = { statusCode: 200, corpo: null };
	res.status = jest.fn((code) => { res.statusCode = code; return res; });
	res.json = jest.fn((dados) => { res.corpo = dados; return res; });
	return res;
}

beforeEach(() => {
	jest.clearAllMocks();
	process.env.SECRET = 'segredo-teste';
	PagIniUsuario.findOne.mockResolvedValue(null);
});

describe('POST /auth/acessar_como', () => {
	test('403 quando usuário comum tenta acessar como outro colaborador', async () => {
		const req = { userId: 10, supervisor: 'N', restrito: false, body: { colaborador_id: 20 }, headers: {} };
		const res = criarRes();

		await auth.acessarComo(req, res);

		expect(res.statusCode).toBe(403);
		expect(res.corpo.auth).toBe(false);
	});

	test('409 quando já está acessando como outro colaborador', async () => {
		const req = {
			userId: 20, supervisor: 'S', restrito: false,
			acessadoPor: { codigo: 1, nome: 'Thiago', apelido: 'THIAGO' },
			body: { colaborador_id: 30 }, headers: {},
		};
		const res = criarRes();

		await auth.acessarComo(req, res);

		expect(res.statusCode).toBe(409);
	});

	test('422 quando colaborador alvo está inativo, bloqueado ou sem acesso', async () => {
		const casos = [
			{ ativo: 'N', acesso: 'S', bloqueado: 'N', trecho: /inativo/i },
			{ ativo: 'S', acesso: 'N', bloqueado: 'N', trecho: /não possui acesso/i },
			{ ativo: 'S', acesso: 'S', bloqueado: 'S', trecho: /bloqueado/i },
		];
		for (const caso of casos) {
			Colaborador.findOne.mockResolvedValueOnce(criarColab({ codigo: 20, nome: 'Maria', apelido: 'MARIA', ...caso }));
			const req = { userId: 1, supervisor: 'S', restrito: false, body: { colaborador_id: 20 }, headers: {} };
			const res = criarRes();
			await auth.acessarComo(req, res);
			expect(res.statusCode).toBe(422);
			expect(res.corpo.message).toMatch(caso.trecho);
		}
	});

	test('404 quando colaborador alvo não existe', async () => {
		Colaborador.findOne.mockResolvedValueOnce(null);
		const req = { userId: 1, supervisor: 'S', restrito: false, body: { colaborador_id: 999 }, headers: {} };
		const res = criarRes();

		await auth.acessarComo(req, res);

		expect(res.statusCode).toBe(404);
	});

	test('200 para supervisor: gera JWT com permissões do alvo e acessado_por do supervisor', async () => {
		const alvo = criarColab({ codigo: 25, nome: 'Maria Silva', apelido: 'MARIA', ativo: 'S', acesso: 'S', bloqueado: 'N', supervisor: 'N', tipo: 'V' });
		const origem = criarColab({ codigo: 1, nome: 'Thiago', apelido: 'THIAGO', supervisor: 'S' });
		Colaborador.findOne
			.mockResolvedValueOnce(alvo)
			.mockResolvedValueOnce(origem)
			.mockResolvedValueOnce(origem);

		const req = {
			userId: 1, supervisor: 'S', restrito: false,
			empresa: { cnpj: '12345678000190', prefixo: 'teste', ip: '127.0.0.1' },
			body: { colaborador_id: 25 }, headers: {}, ip: '127.0.0.1',
		};
		const res = criarRes();

		await auth.acessarComo(req, res);

		expect(res.statusCode).toBe(200);
		expect(res.corpo.auth).toBe(true);
		expect(res.corpo.usuario.codigo).toBe(25);
		expect(res.corpo.usuario.supervisor).toBe('N');
		expect(res.corpo.acessado_por).toEqual({ codigo: 1, nome: 'Thiago', apelido: 'THIAGO', restrito: false });

		const decodificado = jwt.verify(res.corpo.token, process.env.SECRET);
		expect(decodificado.codigo).toBe(25);
		expect(decodificado.supervisor).toBe('N');
		expect(decodificado.restrito).toBeUndefined();
		expect(decodificado.acessado_por).toEqual({ codigo: 1, nome: 'Thiago', apelido: 'THIAGO', restrito: false });
		expect(LogSistema.create).toHaveBeenCalledWith(expect.objectContaining({
			historico: expect.stringContaining('Thiago iniciou acesso utilizando a conta de Maria Silva'),
		}));
	});

	test('200 para acesso restrito: pode assumir até o colaborador 1 sem herdar restrito', async () => {
		const alvo = criarColab({ codigo: 1, nome: 'Admin Local', apelido: 'ADMIN', ativo: 'S', acesso: 'S', bloqueado: 'N', supervisor: 'N', tipo: 'F' });
		Colaborador.findOne
			.mockResolvedValueOnce(alvo)
			.mockResolvedValueOnce(alvo);

		const req = {
			userId: 1, supervisor: 'S', restrito: true, restritoUsuario: 'suporte@xkeysti.com.br',
			body: { colaborador_id: 1 }, headers: {}, ip: '127.0.0.1',
		};
		const res = criarRes();

		await auth.acessarComo(req, res);

		expect(res.statusCode).toBe(200);
		const decodificado = jwt.verify(res.corpo.token, process.env.SECRET);
		expect(decodificado.supervisor).toBe('N');
		expect(decodificado.restrito).toBeUndefined();
		expect(decodificado.acessado_por).toEqual({
			codigo: 1, nome: 'suporte@xkeysti.com.br', apelido: 'suporte@xkeysti.com.br', restrito: true,
		});
	});
});

describe('Auditoria com acesso como outro colaborador', () => {
	test('grava "Alteração feita por Fulano utilizando a conta de Ciclano" em log_alteracao e log do desktop', async () => {
		Colaborador.findOne.mockResolvedValue({ apelido: 'MARIA', nome: 'Maria Silva' });
		const req = {
			userId: 25,
			acessadoPor: { codigo: 1, nome: 'Thiago', apelido: 'THIAGO', restrito: false },
			headers: {}, ip: '10.0.0.1',
		};

		await auditoria.registrar(req, {
			tabela: 'cad_forn', entidade: 'Fornecedor', registroId: 50, acao: 'A',
			antes: { nome: 'Antigo' }, depois: { nome: 'Novo' },
			rotulos: { nome: 'Nome' }, descricao: 'FORN TESTE',
		});

		expect(LogAlteracao.create).toHaveBeenCalledTimes(1);
		const gravado = LogAlteracao.create.mock.calls[0][0];
		expect(gravado.usuario_id).toBe(25);
		expect(gravado.apelido).toBe('MARIA');
		expect(gravado.resumo).toContain('[Alteração feita por Thiago utilizando a conta de Maria Silva]');
		expect(gravado.resumo.length).toBeLessThanOrEqual(255);

		expect(LogSistema.create).toHaveBeenCalledTimes(1);
		expect(LogSistema.create.mock.calls[0][0].historico).toContain('Alteração feita por Thiago utilizando a conta de Maria Silva');
	});

	test('pega acessadoPor do contexto AsyncLocalStorage mesmo se req não tiver a propriedade', async () => {
		Colaborador.findOne.mockResolvedValue({ apelido: 'JOAO', nome: 'João' });
		await contexto.executar({ acessadoPor: { codigo: 2, nome: 'Ana', apelido: 'ANA' } }, async () => {
			await auditoria.logDesktop({ userId: 30, headers: {}, ip: '10.0.0.2' }, 'A', 'Baixa de título 100');
		});

		expect(LogSistema.create).toHaveBeenCalledWith(expect.objectContaining({
			historico: 'Baixa de título 100 (Alteração feita por Ana utilizando a conta de João)',
		}));
	});

	test('GET /log_alteracao devolve nota_acesso extraída do resumo', async () => {
		const helper = require('../../utils/helper.util');
		jest.spyOn(helper, 'verificarPermissao').mockResolvedValue(true);
		xlog.query
			.mockResolvedValueOnce([{ total: 1 }])
			.mockResolvedValueOnce([{
				id: 1, data_hora: '2026-11-26 16:00:00', usuario_id: 25, apelido: 'MARIA',
				origem: 'SAXWEB', ip: '10.0.0.1', tabela: 'cad_forn', registro_id: '50', acao: 'A',
				resumo: 'Fornecedor 50 (TESTE) alterado: Nome [Alteração feita por Thiago utilizando a conta de Maria Silva]',
				alteracoes: JSON.stringify([{ campo: 'nome', rotulo: 'Nome', de: 'Antigo', para: 'Novo' }]),
			}]);

		const req = { userId: 1, query: {} };
		const res = criarRes();
		await logAlteracaoCtrl.index(req, res);

		expect(res.corpo.data[0].nota_acesso).toBe('Alteração feita por Thiago utilizando a conta de Maria Silva');
	});
});
