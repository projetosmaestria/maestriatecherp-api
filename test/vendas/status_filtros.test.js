/*
 * Testes de Vendas > Cadastros > Status, sem banco: catálogos do filtro avançado e das colunas, filtros prontos e a
 * listagem com filtro avançado, somente_total, colunas escolhidas e ordem.
 * Rodar: npx jest test/vendas/status_filtros
 */
jest.mock('../../models/vendas/status', () => ({
	rawAttributes: {
		exibir_em_orcamentos: { field: 'EXIBIR_EM_ORCAMENTOS' }, exibir_em_pedidos: { field: 'EXIBIR_EM_PEDIDOS' },
		aprovar_ordem_servico: { field: 'APROVAR_ORDEM_SERVICO' }, site: { field: 'SITE' }, visivel_cliente_online: { field: 'VISIVEL_CLIENTE_ONLINE' },
	},
	count: jest.fn(async () => 2),
	findAll: jest.fn(async () => [{ dataValues: { codigo: 1, descricao: 'Aprovado', col_orcamentos: 3 } }]),
}));
jest.mock('../../models/vendas/pedido', () => ({}));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));

const { Op } = require('sequelize');
const Status = require('../../models/vendas/status');
const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/vendas/status_filtros');
const controller = require('../../controllers/vendas/status');

const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	r.send = (c) => { r.corpo = c; return r; };
	return r;
};

// Texto do WHERE montado pelo controller (literais do filtro avançado)
function literais(no) {
	if (!no || typeof no !== 'object') return String(no);
	if (no.val !== undefined) return String(no.val);
	return [...Object.keys(no), ...Object.getOwnPropertySymbols(no)].map((k) => literais(no[k])).join(' ');
}

beforeEach(() => jest.clearAllMocks());

describe('catálogos', () => {
	test('campos e colunas válidos, com os usos e a Mercos', () => {
		for (const c of Object.values(filtros.campos())) {
			expect(['texto', 'numero', 'data', 'lista', 'sn']).toContain(c.tipo);
			expect(typeof c.sql).toBe('string');
		}
		for (const chave of ['descricao', 'codigo', 'ativo', 'ordem', 'exibir_em_orcamentos', 'exibir_em_pedidos', 'aprovar_ordem_servico', 'site',
			'visivel_cliente_online', 'status_projeto', 'mostrar_financeiro', 'mostrar_fase', 'mostrar_lead', 'encerra_estrategia',
			'motivo_pausa', 'orcamentos', 'compras', 'codigo_mercos', 'integra_mercos', 'data_cadastro', 'data_alteracao']) {
			expect(filtros.campos()[chave]).toBeTruthy();
		}
		expect(filtros.campos().orcamentos.sql).toContain('dp_principal.cad_orca');
		expect(filtros.campos().codigo_mercos.sql).toContain('status_mercos_ids');
		expect(filtros.campos().integra_mercos.sql).toContain('status_mercos_filial');
		expect(colunasGrid.colunasPadrao(filtros.colunas())).toEqual(['codigo', 'descricao', 'usos', 'ordem', 'situacao']);
		// A descrição é fixa: entra mesmo sem ser pedida
		expect(colunasGrid.colunasValidas(filtros.colunas(), 'cor,orcamentos')).toEqual(['descricao', 'cor', 'orcamentos']);
	});

	test('colunas com dado ordenam por campo da tabela; as calculadas têm SQL', () => {
		for (const [chave, c] of Object.entries(filtros.colunas())) {
			expect(c.dado || c.sql).toBeTruthy();
			if (c.sql) expect(c.dado).toBeUndefined();
			if (chave === 'usos') expect(c.ordem).toBe(false);
		}
	});

	test('filtros prontos compilam; ordem vazia não confunde com zero', () => {
		for (const a of filtros.ATALHOS) expect(compilar(a.definicao, filtros.campos()).sql).toBeTruthy();
		const vazio = compilar({ op: 'E', itens: [{ campo: 'ordem', operador: 'sem_ordem' }] }, filtros.campos());
		expect(vazio.sql).toBe('((cad_status.ORDEM IS NULL))');
		const ativo = compilar({ op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }] }, filtros.campos());
		expect(ativo.sql).toContain("IF(cad_status.SITUACAO = 'True', 'S', 'N')");
	});

	test('GET /status/filtros devolve os campos sem SQL e os filtros prontos', async () => {
		const res = resposta();
		await filtros.catalogo({}, res);
		expect(res.corpo.campos.length).toBe(Object.keys(filtros.campos()).length);
		expect(res.corpo.campos[0].sql).toBeUndefined();
		expect(res.corpo.atalhos.length).toBeGreaterThan(0);
	});
});

describe('listagem', () => {
	test('somente_total com filtro avançado: só a contagem, com o valor escapado', async () => {
		const res = resposta();
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'descricao', operador: 'contem', valor: 'aprov' }] });
		await controller.index({ query: { situacao: '', somente_total: '1', avancado } }, res);
		expect(res.corpo).toEqual({ total: 2 });
		expect(Status.findAll).not.toHaveBeenCalled();
		const [{ where }] = Status.count.mock.calls[0];
		expect(literais(where)).toContain("cad_status.DESCRICAO LIKE '%aprov%'");
	});

	test('filtro avançado inválido: 422 sem consultar', async () => {
		const res = resposta();
		await controller.index({ query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } }, res);
		expect(res.statusCode).toBe(422);
		expect(Status.count).not.toHaveBeenCalled();
	});

	test('colunas escolhidas entram como col_<chave> e ordenam; situação padrão só ativos', async () => {
		const res = resposta();
		await controller.index({ query: { colunas: 'descricao,orcamentos,inexistente', ordem: JSON.stringify([{ campo: 'orcamentos', ordem: 'desc' }]), limit: '25', offset: '0' } }, res);
		const [consulta] = Status.findAll.mock.calls[0];
		expect(consulta.attributes.include.map(([, nome]) => nome)).toEqual(['col_orcamentos']);
		expect(consulta.order[0][0].val).toBe('`col_orcamentos`');
		expect(consulta.order[0][1]).toBe('DESC');
		expect(consulta.limit).toBe(25);
		expect(consulta.where[Op.and][0]).toEqual({ SITUACAO: 'True' });
		expect(res.corpo).toEqual({ total: 2, data: [{ codigo: 1, descricao: 'Aprovado', col_orcamentos: 3 }] });
	});

	test('ordem por campo da tabela e ordem inválida volta à padrão', async () => {
		await controller.index({ query: { ordem: JSON.stringify([{ campo: 'data_cadastro', ordem: 'asc' }]) } }, resposta());
		expect(Status.findAll.mock.calls[0][0].order[0]).toEqual(['data_cadastro', 'ASC']);
		await controller.index({ query: { ordem: JSON.stringify([{ campo: 'DROP TABLE', ordem: 'asc' }]) } }, resposta());
		await controller.index({ query: { ordem: JSON.stringify([{ campo: 'ordem', ordem: 'desc' }]) } }, resposta());
		// Pela ordem, os status sem ordem ficam por último também na ordem decrescente
		expect(Status.findAll.mock.calls[2][0].order[0][0].val).toBe('ORDEM IS NULL');
		expect(Status.findAll.mock.calls[2][0].order[1]).toEqual(['ordem', 'DESC']);
		expect(Status.findAll.mock.calls[1][0].order[1]).toEqual(['ordem', 'ASC']);
		expect(Status.findAll.mock.calls[1][0].attributes).toBeUndefined();
	});
});

describe('exclusão', () => {
	test('status usado como motivo de pausa da produção não é excluído (409); banco sem produção é ignorado', async () => {
		const principal = require('../../databases/sq_principal');
		const helper = require('../../utils/helper.util');
		jest.spyOn(helper, 'verificarPermissao').mockResolvedValue(true);
		Status.findOne = jest.fn(async () => ({ descricao: 'Falta de material' }));
		Status.destroy = jest.fn();
		principal.query.mockImplementation(async (sql) => (/apontamento_parada/.test(sql) ? [{ qtd: 2 }] : [{ qtd: 0 }]));
		const res = resposta();
		await controller.delete({ params: { id: '16' }, userId: 1 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toContain('paradas de produção (2)');
		expect(Status.destroy).not.toHaveBeenCalled();

		principal.query.mockImplementation(async (sql) => { if (/apontamento_parada/.test(sql)) throw new Error("Table doesn't exist"); return [{ qtd: 0 }]; });
		Status.findAll.mockResolvedValueOnce([]);
		Status.destroy = jest.fn(async () => 1);
		const ok = resposta();
		await controller.delete({ params: { id: '16' }, userId: 1 }, ok);
		expect(ok.statusCode).toBe(200);
		expect(Status.destroy).toHaveBeenCalled();
	});
});

describe('motivo de pausa do PPCP', () => {
	const requisicao = (body) => ({ body, params: { id: '1' }, userId: 1 });
	beforeEach(() => jest.spyOn(require('../../utils/helper.util'), 'verificarPermissao').mockResolvedValue(true));
	afterEach(() => jest.restoreAllMocks());

	test('grava True/False ao incluir', async () => {
		for (const [enviado, gravado] of [['True', 'True'], ['False', 'False']]) {
			Status.create = jest.fn(async (d) => ({ ...d, get: (c) => (typeof c === 'string' ? 7 : { ...d }) }));
			await controller.create(requisicao({ descricao: 'Falta de material', cor: 255, mostrar_motivo_pausa: enviado }), resposta());
			expect(Status.create.mock.calls[0][0].mostrar_motivo_pausa).toBe(gravado);
		}
	});

	test('alteração sem o campo não mexe no que está gravado, e com o campo registra o rótulo no histórico', async () => {
		const auditoria = require('../../utils/auditoria');
		const item = { descricao: 'Falta de material', get: (c) => (typeof c === 'string' ? 7 : { mostrar_motivo_pausa: 'True' }), update: jest.fn(async () => {}) };
		Status.findOne = jest.fn(async () => item);
		await controller.update(requisicao({ descricao: 'Falta de material' }), resposta());
		expect(item.update.mock.calls[0][0]).not.toHaveProperty('mostrar_motivo_pausa');
		await controller.update(requisicao({ mostrar_motivo_pausa: 'False' }), resposta());
		expect(item.update.mock.calls[1][0].mostrar_motivo_pausa).toBe('False');
		expect(auditoria.registrar.mock.calls[0][1].rotulos.mostrar_motivo_pausa).toBe('PPCP: motivo de pausa');
	});
});
