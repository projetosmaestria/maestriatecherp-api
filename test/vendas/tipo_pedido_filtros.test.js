/*
 * Testes de Vendas > Cadastros > Tipos de pedido, sem banco: catálogos do filtro avançado e das colunas, filtros prontos,
 * a listagem com filtro avançado, somente_total, colunas escolhidas e ordem, o parâmetro "Permitir exigir anexo no
 * pedido" na gravação e os usos conferidos antes de excluir.
 * Rodar: npx jest test/vendas/tipo_pedido_filtros
 */
jest.mock('../../models/vendas/tipo_pedido', () => ({
	count: jest.fn(async () => 2),
	findAll: jest.fn(async () => [{ codigo: 1, tipo: 'Venda balcão', col_pedidos: 3 }]),
	findOne: jest.fn(),
	create: jest.fn(),
	destroy: jest.fn(async () => 1),
}));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));

const { Op } = require('sequelize');
const TipoPedido = require('../../models/vendas/tipo_pedido');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/vendas/tipo_pedido_filtros');
const controller = require('../../controllers/vendas/tipo_pedido');

const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	r.send = (c) => { r.corpo = c; return r; };
	return r;
};

// Texto do WHERE montado pela listagem (literais do filtro avançado)
function literais(no) {
	if (!no || typeof no !== 'object') return String(no);
	if (no.val !== undefined) return String(no.val);
	return [...Object.keys(no), ...Object.getOwnPropertySymbols(no)].map((k) => literais(no[k])).join(' ');
}

beforeEach(() => {
	jest.clearAllMocks();
	principal.query.mockImplementation(async () => []);
});

describe('catálogos', () => {
	test('campos válidos, com todos os campos do cadastro, os usos e a Mercos', () => {
		for (const c of Object.values(filtros.campos())) {
			expect(['texto', 'numero', 'data', 'lista', 'sn']).toContain(c.tipo);
			expect(typeof c.sql).toBe('string');
		}
		for (const chave of ['descricao', 'codigo', 'ativo', 'codigo_externo', 'vendas', 'compras', 'site', 'dias_parcela_faturamento',
			'obrigatorio_anexo_pedido', 'pedidos', 'compras_qtd', 'colaboradores', 'codigo_mercos', 'integra_mercos', 'data_cadastro']) {
			expect(filtros.campos()[chave]).toBeTruthy();
		}
		expect(filtros.campos().pedidos.sql).toContain('dp_principal.cad_orca');
		expect(filtros.campos().compras_qtd.sql).toContain('dp_principal.cad_comp');
		expect(filtros.campos().codigo_mercos.sql).toContain('tipo_pedido_mercos_ids');
	});

	test('colunas: padrão, fixa e dado/sql coerentes; campos e colunas alinhados', () => {
		const catalogo = filtros.colunas();
		expect(colunasGrid.colunasPadrao(catalogo)).toEqual(['codigo', 'descricao', 'usos', 'dias_parcela_faturamento', 'situacao']);
		expect(colunasGrid.colunasValidas(catalogo, 'pedidos,site')).toEqual(['descricao', 'pedidos', 'site']);
		for (const [chave, c] of Object.entries(catalogo)) {
			expect(c.dado || c.sql).toBeTruthy();
			if (c.sql) expect(c.dado).toBeUndefined();
			// Toda coluna do cadastro também existe no filtro avançado (usos e situação têm campos próprios)
			if (!['usos', 'situacao'].includes(chave)) expect(filtros.campos()[chave]).toBeTruthy();
		}
	});

	test('filtros prontos compilam; dias vazios não confundem com zero', () => {
		for (const a of filtros.ATALHOS) expect(compilar(a.definicao, filtros.campos()).sql).toBeTruthy();
		const vazio = compilar({ op: 'E', itens: [{ campo: 'dias_parcela_faturamento', operador: 'sem_dias' }] }, filtros.campos());
		expect(vazio.sql).toContain('NULLIF(tipos_pedidos.DIAS_PARCELA_FATURAMENTO, 0) IS NULL');
		const ativo = compilar({ op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }] }, filtros.campos());
		expect(ativo.sql).toContain("IF(tipos_pedidos.ATIVO = 1, 'S', 'N')");
	});

	test('GET /tipo_pedido/filtros devolve os campos sem SQL e os filtros prontos', async () => {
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
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'descricao', operador: 'contem', valor: 'balc' }] });
		await controller.index({ query: { somente_total: '1', avancado } }, res);
		expect(res.corpo).toEqual({ total: 2 });
		expect(TipoPedido.findAll).not.toHaveBeenCalled();
		expect(literais(TipoPedido.count.mock.calls[0][0].where)).toContain("tipos_pedidos.TIPO LIKE '%balc%'");
	});

	test('filtro avançado inválido: 422 sem consultar', async () => {
		const res = resposta();
		await controller.index({ query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } }, res);
		expect(res.statusCode).toBe(422);
		expect(TipoPedido.count).not.toHaveBeenCalled();
	});

	test('colunas escolhidas entram como col_<chave> e ordenam; filtros rápidos continuam valendo', async () => {
		const res = resposta();
		await controller.index({ query: { ativo: '1', uso: 'vendas', colunas: 'descricao,pedidos,inexistente', ordem: JSON.stringify([{ campo: 'pedidos', ordem: 'desc' }]), limit: '25', offset: '0' } }, res);
		const [consulta] = TipoPedido.findAll.mock.calls[0];
		expect(consulta.attributes.include.map(([, nome]) => nome)).toEqual(['col_pedidos']);
		expect(consulta.order[0][0].val).toBe('`col_pedidos`');
		expect(consulta.order[0][1]).toBe('DESC');
		expect(consulta.limit).toBe(25);
		expect(consulta.where[Op.and]).toEqual([{ ativo: 1 }, { vendas: 'S' }]);
		expect(res.corpo.data[0]).toMatchObject({ descricao: 'Venda balcão', col_pedidos: 3 });
	});

	test('ordem por campo da tabela; ordem inválida volta à descrição; sem colunas extras não há attributes', async () => {
		await controller.index({ query: { ordem: JSON.stringify([{ campo: 'dias_parcela_faturamento', ordem: 'asc' }]) } }, resposta());
		expect(TipoPedido.findAll.mock.calls[0][0].order[0]).toEqual(['dias_parcela_faturamento', 'ASC']);
		await controller.index({ query: { ordem: JSON.stringify([{ campo: 'DROP TABLE', ordem: 'asc' }]) } }, resposta());
		expect(TipoPedido.findAll.mock.calls[1][0].order).toEqual([['tipo', 'ASC']]);
		expect(TipoPedido.findAll.mock.calls[1][0].attributes).toBeUndefined();
	});
});

describe('parâmetro "Permitir exigir anexo no pedido"', () => {
	beforeEach(() => jest.spyOn(helper, 'verificarPermissao').mockResolvedValue(true));

	test('com o parâmetro desligado, marcar o anexo obrigatório é recusado (422)', async () => {
		principal.query.mockImplementation(async (sql) => (/OBRIGATORIO_ANEXO_PEDIDO/.test(sql) ? [{ valor: 'N' }] : []));
		TipoPedido.count.mockResolvedValueOnce(0);
		const res = resposta();
		await controller.create({ body: { descricao: 'Bonificação', vendas: 'S', obrigatorio_anexo_pedido: 'S' }, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('Permitir exigir anexo no pedido');
		expect(TipoPedido.create).not.toHaveBeenCalled();
	});

	test('tipo que já exige anexo continua gravando com o parâmetro desligado', async () => {
		principal.query.mockImplementation(async (sql) => (/OBRIGATORIO_ANEXO_PEDIDO/.test(sql) ? [{ valor: 'N' }] : []));
		const registro = { codigo: 8, tipo: 'Bonificação', compras: 'N', vendas: 'S', obrigatorio_anexo_pedido: 'S', ativo: 1, update: jest.fn(async () => {}), get: (c) => (c === 'codigo' ? 8 : registro) };
		TipoPedido.findOne.mockResolvedValueOnce(registro);
		TipoPedido.count.mockResolvedValueOnce(0);
		const res = resposta();
		await controller.update({ params: { id: '8' }, body: { descricao: 'Bonificação', obrigatorio_anexo_pedido: 'S' }, userId: 1 }, res);
		expect(res.statusCode).toBe(200);
		expect(registro.update).toHaveBeenCalled();
	});
});

describe('exclusão', () => {
	test('tipo usado no iFood não é excluído (409); tabela que o cliente não tem é ignorada', async () => {
		jest.spyOn(helper, 'verificarPermissao').mockResolvedValue(true);
		principal.query.mockImplementation(async (sql) => {
			if (/integracao_tray/.test(sql)) throw Object.assign(new Error('x'), { original: { code: 'ER_NO_SUCH_TABLE' } });
			return /food_tipo_pedido_id/.test(sql) ? [{ qtd: 1 }] : [{ qtd: 0 }];
		});
		const res = resposta();
		await controller.delete({ params: { id: '5' }, userId: 1 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toContain('integração iFood (1)');
		expect(res.corpo.bloqueados[0].usos).toEqual(['integração iFood (1)']);
		expect(TipoPedido.destroy).not.toHaveBeenCalled();
		// O banco público é lido na hora (várias empresas na mesma instalação)
		expect(principal.query.mock.calls.some(([sql]) => sql.includes('dp_publico.cad_vend'))).toBe(true);
	});
});
