/*
 * Cadastros > Colaboradores > Grupos de usuários (controllers/geral/grupo_usuario.js e grupo_usuario_filtros.js), sem banco:
 * listagem (filtro avançado inválido 422, contagem, colunas escolhidas), catálogos, exclusão de grupo com colaboradores
 * (409) e "Permissões de Acesso" (407.06): 403 sem a permissão, atualizar colaboradores só para supervisor, log do desktop
 * (permissoes_log) e auditoria do grupo e de cada colaborador alterado.
 * Grupo de usuários não pertence a uma empresa: não há caso de filial não liberada.
 * Rodar: npx jest test/geral/grupo_usuario.test.js
 */

jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (fn) => fn('trx')), query: jest.fn(async () => []), escape: (v) => `'${String(v).replace(/'/g, "''")}'`,
}));
jest.mock('../../models/geral/grupo_usuario', () => ({
	findOne: jest.fn(), findAll: jest.fn(async () => []), count: jest.fn(async () => 0), create: jest.fn(), destroy: jest.fn(async () => 1),
}));
jest.mock('../../models/vendas/permissoes_grupo_usuario', () => ({ findAll: jest.fn(async () => []), destroy: jest.fn(async () => 0), bulkCreate: jest.fn() }));
jest.mock('../../models/vendas/permissoes_funcoes', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../models/vendas/permissoes', () => ({ findAll: jest.fn(async () => []), destroy: jest.fn(async () => 0), bulkCreate: jest.fn() }));
jest.mock('../../models/vendas/permissoes_log', () => ({ bulkCreate: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const principal = require('../../databases/sq_principal');
const GrupoUsuario = require('../../models/geral/grupo_usuario');
const PermissoesGrupoUsuario = require('../../models/vendas/permissoes_grupo_usuario');
const PermissoesFuncoes = require('../../models/vendas/permissoes_funcoes');
const Permissoes = require('../../models/vendas/permissoes');
const PermissoesLog = require('../../models/vendas/permissoes_log');
const controller = require('../../controllers/geral/grupo_usuario');
const filtros = require('../../controllers/geral/grupo_usuario_filtros');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.send = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const grupo = (extra = {}) => {
	const g = { codigo: 2, descricao: 'Vendedores externos', ativo: 'S', data_cadastro: '2026-01-01', ...extra };
	g.get = () => ({ ...g, get: undefined, update: undefined });
	g.update = jest.fn(async (d) => Object.assign(g, d));
	return g;
};
const catalogoPermissoes = (codigos) => PermissoesFuncoes.findAll.mockResolvedValue(codigos.map((c) => ({ item_idx: c, item_nome: 'Item', item: 'Função' })));

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	GrupoUsuario.findOne.mockResolvedValue(grupo());
	PermissoesGrupoUsuario.findAll.mockResolvedValue([{ operacoes: '002.01' }, { operacoes: '002.02' }]);
	catalogoPermissoes(['002.01', '002.02', '002.03']);
	principal.query.mockResolvedValue([]);
	Permissoes.findAll.mockResolvedValue([]);
});

describe('Listagem', () => {
	test('filtro avançado com campo fora do catálogo: 422', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 1 }] });
		expect((await pedir(controller.index, { query: { avancado } })).statusCode).toBe(422);
		expect(GrupoUsuario.findAll).not.toHaveBeenCalled();
	});

	test('somente_total devolve só a contagem', async () => {
		GrupoUsuario.count.mockResolvedValue(4);
		const res = await pedir(controller.index, { query: { somente_total: '1' } });
		expect(res.corpo).toEqual({ total: 4 });
		expect(GrupoUsuario.findAll).not.toHaveBeenCalled();
	});

	test('filtro avançado válido e colunas escolhidas entram na consulta', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'colaboradores', operador: 'igual', valor: 0 }] });
		await pedir(controller.index, { query: { avancado, colunas: 'descricao,colaboradores_ativos,permissoes', limit: '25' } });
		const opcoes = GrupoUsuario.findAll.mock.calls[0][0];
		expect(opcoes.attributes.include.map((a) => a[1])).toEqual(['qtd_permissoes', 'qtd_colaboradores', 'col_colaboradores_ativos', 'col_permissoes']);
		expect(require("util").inspect(opcoes.where, { depth: 8 })).toMatch(/teste_publico\.cad_vend/);
	});

	test('sem avancado e sem colunas a resposta é a de sempre (buscas de outras telas)', async () => {
		await pedir(controller.index, { query: { texto: 'vend', limit: '10' } });
		const opcoes = GrupoUsuario.findAll.mock.calls[0][0];
		expect(opcoes.attributes.include.map((a) => a[1])).toEqual(['qtd_permissoes', 'qtd_colaboradores']);
	});

	test('catálogos: Grupo é coluna fixa e os campos cobrem o cadastro e os vínculos', () => {
		expect(filtros.colunas().descricao.fixa).toBe(true);
		const campos = Object.keys(filtros.campos());
		for (const c of ['descricao', 'codigo', 'ativo', 'data_cadastro', 'permissoes', 'permissao', 'colaboradores', 'colaborador', 'divergentes']) expect(campos).toContain(c);
	});
});

describe('Exclusão', () => {
	test('grupo com colaboradores: 409 e nada é excluído', async () => {
		principal.query.mockResolvedValue([{ grupo: 2, qtd: 3 }]);
		const res = await pedir(controller.delete, { params: { id: '2' } });
		expect(res.statusCode).toBe(409);
		expect(GrupoUsuario.destroy).not.toHaveBeenCalled();
	});
});

describe('Permissões de Acesso (407.06)', () => {
	test('sem 407.06: 403 com o caminho da permissão e nada gravado', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '407.06');
		const res = await pedir(controller.permissoes, { params: { id: '2' }, body: { permissoes: ['002.01'] } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/407 - Grupos de Usuários/);
		expect(PermissoesGrupoUsuario.bulkCreate).not.toHaveBeenCalled();
	});

	test('atualizar os colaboradores do grupo: só supervisor ou acesso restrito', async () => {
		const res = await pedir(controller.permissoes, { params: { id: '2' }, body: { permissoes: ['002.01'], atualizar_colaboradores: true } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/supervisor/);
		expect(principal.transaction).not.toHaveBeenCalled();
	});

	test('permissão fora do catálogo: 422', async () => {
		const res = await pedir(controller.permissoes, { params: { id: '2' }, body: { permissoes: ['999.99'] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/999\.99/);
	});

	test('grava a diferença, o log do desktop e a auditoria do grupo', async () => {
		const res = await pedir(controller.permissoes, { params: { id: '2' }, body: { permissoes: ['002.01', '002.03'] } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ incluidas: 1, retiradas: 1, colaboradores_atualizados: 0 });
		expect(PermissoesGrupoUsuario.destroy).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ grupo_usuario_id: '2' }) }));
		const log = PermissoesLog.bulkCreate.mock.calls[0][0];
		expect(log).toEqual(expect.arrayContaining([
			expect.objectContaining({ vendedor: 0, grupo_usuario_id: 2, opcoes_excluida: '002.02' }),
			expect.objectContaining({ vendedor: 0, grupo_usuario_id: 2, opcoes_incluida: '002.03' }),
		]));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'grupo_usuario', acao: 'A' }));
	});

	test('supervisor atualiza os colaboradores do grupo com as permissões do grupo', async () => {
		principal.query.mockResolvedValue([{ codigo: 7, nome: 'Colaborador Fictício' }, { codigo: 8, nome: 'Outro Fictício' }]);
		// Colaborador 7 tem uma permissão a mais; o 8 já está igual ao grupo
		Permissoes.findAll.mockImplementation(async ({ where }) => (where.colaborador === 7 ? [{ operacoes: '002.01' }, { operacoes: '005.01' }] : [{ operacoes: '002.01' }, { operacoes: '002.02' }]));
		const res = await pedir(controller.permissoes, { supervisor: 'S', params: { id: '2' }, body: { permissoes: ['002.01', '002.02'], atualizar_colaboradores: true } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.colaboradores_atualizados).toBe(1);
		expect(Permissoes.destroy).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ colaborador: 7 }) }));
		expect(Permissoes.bulkCreate).toHaveBeenCalledWith([{ colaborador: 7, operacoes: '002.02' }], expect.anything());
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_vend', registroId: 7 }));
	});
});
