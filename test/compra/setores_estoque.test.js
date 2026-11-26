/*
 * Testes de Compras > Cadastros > Setores de estoque, sem banco: catálogos do filtro avançado e das colunas (campos
 * válidos, valor do estoque só com 009.11), setores do token de API (o laço antigo devolvia lista vazia), setores do
 * colaborador (supervisor e acesso restrito veem todos), exclusão bloqueada do setor que compõe o estoque atual (como
 * o desktop), setor de empresa não liberada = 404 e setor novo só com os produtos ativos.
 * Rodar: npx jest test/compra/setores_estoque
 */
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async () => []), escape: (v) => `'${v}'`,
	transaction: jest.fn(async (fn) => fn({})),
}));
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../models/compra/setor', () => ({
	findAll: jest.fn(async () => []), findOne: jest.fn(async () => null), count: jest.fn(async () => 0),
	create: jest.fn(), destroy: jest.fn(async () => 1), rawAttributes: { codigo: {}, nome: {}, filial: {}, ativo: {} },
}));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => null), count: jest.fn(async () => 1) }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn(async () => ({ supervisor: 'N' })) }));
jest.mock('../../models/compra/setores_vendedor', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../models/geral/api_sax_setor_estoque', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../models/compra/produto', () => ({}));
jest.mock('../../models/compra/produto_setor', () => ({}));
jest.mock('../../models/parametro/parametros', () => ({ findOne: jest.fn(async () => null) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null, PRINCIPAL: 'dp_principal' }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarCodificarPk: (v) => v, verificarDecodificarPk: (v) => v,
}));

const { Op } = require('sequelize');
const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const helper = require('../../utils/helper.util');
const principal = require('../../databases/sq_principal');
const Setor = require('../../models/compra/setor');
const SetorVendedor = require('../../models/compra/setores_vendedor');
const APISaxSetorEstoque = require('../../models/geral/api_sax_setor_estoque');
const filiais = require('../../utils/filiais_usuario');
const { emUso } = require('../../utils/usos');
const filtros = require('../../controllers/compra/setor_filtros');
const servico = require('../../services/compras/setor');
const controller = require('../../controllers/compra/setor');

const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	r.send = (c) => { r.corpo = c; return r; };
	return r;
};
// Registro do model: getters como o Sequelize (estoque atual em S/N, padrão em X/vazio)
const registro = (dados) => ({ ...dados, get: () => ({ ...dados }) });

beforeEach(() => {
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql) => (/information_schema/.test(sql) ? ['GERAR_LOTEPRODUCAO', 'SITE', 'DROPSHIP', 'GERAR_BI'].map((c) => ({ c })) : []));
});

describe('catálogos', () => {
	test('campos e colunas válidos, com as marcações do desktop', () => {
		const campos = filtros.campos();
		const colunas = filtros.colunas();
		for (const [chave, c] of Object.entries(campos)) {
			expect(['texto', 'numero', 'data', 'lista', 'sn']).toContain(c.tipo);
			expect(typeof c.sql === 'string' || typeof c.sql === 'function').toBe(true);
			expect(c.rotulo).toBeTruthy();
			expect(chave).toMatch(/^[a-z_]+$/);
		}
		for (const chave of ['gerar_loteproducao', 'site', 'dropship', 'gerar_bi', 'est_atual', 'empresa', 'movimentos', 'colaboradores']) expect(campos[chave]).toBeTruthy();
		expect(campos.est_atual.sql).toBe("IF(setores.EST_ATUAL = 'X', 'S', 'N')");
		expect(colunasGrid.colunasPadrao(colunas)).toEqual(['setor', 'empresa', 'produtos_estoque', 'marcacoes', 'ativo']);
		expect(colunas.setor.fixa).toBe(true);
	});

	test('filtros prontos compilam; o valor do estoque só com 009.11', async () => {
		for (const a of filtros.ATALHOS) expect(compilar(a.definicao, filtros.campos()).sql).toBeTruthy();
		helper.verificarPermissao.mockResolvedValueOnce(false);
		const semCustos = await filtros.permitido({ userId: 9 });
		expect(colunasGrid.colunasValidas(filtros.colunas(), 'setor,valor_estoque,movimentos', semCustos)).toEqual(['setor', 'movimentos']);
		const comCustos = await filtros.permitido({ userId: 1 });
		expect(colunasGrid.colunasValidas(filtros.colunas(), 'setor,valor_estoque', comCustos)).toEqual(['setor', 'valor_estoque']);
	});

	test('base sem a coluna: a marcação vale "Não" e não entra no SQL', async () => {
		// Módulos isolados: o cache de colunas e o banco simulado deste teste não valem para os outros
		let f;
		jest.isolateModules(() => {
			require('../../databases/sq_principal').query.mockImplementation(async () => [{ c: 'SITE' }]);
			f = require('../../controllers/compra/setor_filtros');
		});
		await f.colunasOpcionais();
		expect(f.campos().gerar_bi.sql).toBe("'N'");
		expect(f.campos().site.sql).toContain('setores.SITE');
	});
});

describe('restrições da lista', () => {
	test('token de API sem "todos os setores": só os setores marcados (antes voltava vazio)', async () => {
		expect(await servico.setoresDoToken({ permitir_todos_setores: 'S', id: 1 })).toBeNull();
		APISaxSetorEstoque.findAll.mockResolvedValueOnce([{ setor_estoque_id: 2 }, { setor_estoque_id: 5 }, { setor_estoque_id: 2 }]);
		expect(await servico.setoresDoToken({ permitir_todos_setores: 'N', id: 3 })).toEqual([2, 5]);
		APISaxSetorEstoque.findAll.mockResolvedValueOnce([{ setor_estoque_id: 2 }]);
		await servico.list({ token_api: { permitir_todos_setores: 'N', id: 3 }, supervisor: 'S' });
		const where = Setor.count.mock.calls[0][0].where;
		const codigos = where.map((w) => w[Op.and] && w[Op.and].codigo && w[Op.and].codigo[Op.in]).filter(Boolean);
		expect(codigos).toEqual([[2]]);
	});

	test('supervisor (com espaço/minúscula) e acesso restrito veem todos; colaborador vê os liberados', async () => {
		expect(await servico.setoresDoColaborador({ userId: 1, supervisor: ' s' })).toBeNull();
		expect(await servico.setoresDoColaborador({ userId: 1, restrito: true })).toBeNull();
		SetorVendedor.findAll.mockResolvedValueOnce([{ dataValues: { setor: 4 } }]);
		expect(await servico.setoresDoColaborador({ userId: 7, supervisor: 'N' })).toEqual([4]);
		SetorVendedor.findAll.mockResolvedValueOnce([]);
		expect(await servico.setoresDoColaborador({ userId: 7, supervisor: 'N' })).toBeNull();
	});
});

describe('cadastro', () => {
	test('setor de empresa não liberada: 404', async () => {
		Setor.findOne.mockResolvedValueOnce(registro({ codigo: 7, filial: 2, nome: 'Loja Londrina', est_atual: 'S', padrao_venda: '', padrao_compra: '', padrao_producao: '' }));
		filiais.liberada.mockResolvedValueOnce(false);
		const res = resposta();
		await controller.read({ params: { id: '7' }, userId: 3 }, res);
		expect(res.statusCode).toBe(404);
	});

	test('setor que compõe o estoque atual não é excluído (409), nem os outros selecionados', async () => {
		Setor.findAll.mockResolvedValueOnce([
			registro({ codigo: 6, filial: 1, nome: 'Depósito externo', est_atual: 'S' }),
			registro({ codigo: 10, filial: 1, nome: 'Quarentena', est_atual: 'N' }),
		]);
		emUso.mockResolvedValue([]);
		const res = resposta();
		await controller.delete({ params: { id: '6,10' }, userId: 1 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados).toEqual([expect.stringMatching(/^6 - Depósito externo: compõe o estoque atual/)]);
		expect(Setor.destroy).not.toHaveBeenCalled();
	});

	test('setor novo: só os produtos ativos entram na grade do setor e as marcações novas são gravadas', async () => {
		Setor.create.mockResolvedValueOnce({ get: () => 11 });
		Setor.findOne.mockResolvedValueOnce(registro({ codigo: 11, filial: 1, nome: 'Novo', est_atual: 'N', padrao_venda: '', padrao_compra: '', padrao_producao: '' }));
		const res = resposta();
		await controller.create({ body: { nome: 'Novo', filial: 1, est_atual: 'N', site: 'S' }, userId: 1 }, res);
		expect(res.corpo).toMatchObject({ codigo: 11 });
		const sqls = principal.query.mock.calls.map(([sql]) => sql);
		expect(sqls.find((s) => /INSERT INTO dp_principal\.prod_setor/.test(s))).toMatch(/p\.ATIVO = 'S'/);
		const atualiza = principal.query.mock.calls.find(([sql]) => /UPDATE dp_principal\.setores SET/.test(sql));
		expect(atualiza[1].replacements).toMatchObject({ site: 'S', gerar_bi: 'N', codigo: 11 });
	});
});
