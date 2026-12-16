/*
 * Testes do Relatório de estoque e entrega futura (services/estoque/entrega_futura.js, services/estoque/pedidos_venda.js
 * e controllers/compra/estoque_entrega_futura.js), sem banco: estoque na data (estoque atual − movimentos depois da
 * data), a entregar pela regra do estoque real, saldo e custo do saldo, produtos exibidos, unidade, agrupamento por
 * grupo, detalhes dos pedidos, setores do relatório, permissões 051.02 e 009.11.
 * Rodar: npx jest test/compra/estoque_entrega_futura
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S' }));
jest.mock('../../controllers/compra/planilha_estoque', () => ({
	setoresLiberados: jest.fn(), casasDecimais: jest.fn(async () => ({ quantidade: 3, unitario: 2 })),
}));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const planilha = require('../../controllers/compra/planilha_estoque');
const pedidosVenda = require('../../services/estoque/pedidos_venda');
const servico = require('../../services/estoque/entrega_futura');
const controller = require('../../controllers/compra/estoque_entrega_futura');

const filtros = (extra = {}) => ({ ...controller.lerFiltros({ data: '2026-12-15' }), setores: [1], ver_custos: true, ...extra });
const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const pedido = (pedidoCod, produto, aEntregar, extra = {}) => ({
	pedido: pedidoCod, produto, data: '2026-12-01', previsao: null, situacao: 'AI', setor: 1, tipo_pedido: 2,
	tipo_pedido_nome: 'VENDA', cliente: 'Cliente Teste', pedida: aEntregar, entregue: 0, a_entregar: aEntregar, ...extra,
});

/*
 * Base fictícia (setor 1):
 *   10 Parafuso (grupo 1 Fixação): estoque atual 120, entrou 20 depois da data -> 100 na data; pedidos 30 + 20 -> saldo 50
 *   11 Porca    (grupo 1 Fixação): estoque 10, pedido 25 -> saldo -15 (falta)
 *   12 Arruela  (grupo 2 Acessórios): estoque 40, sem pedido
 *   13 Rebite   (grupo 2 Acessórios): sem estoque, pedido 5 -> saldo -5
 *   14 Prego: estoque atual 3, entrou 3 depois da data -> 0 na data, sem pedido -> fica de fora
 */
function prepararBanco({ pedidos } = {}) {
	db.query.mockImplementation(async (sql) => {
		if (sql.includes('FROM dp_principal.prod_setor')) return [
			{ produto: 10, quantidade: 120 }, { produto: 11, quantidade: 10 }, { produto: 12, quantidade: 40 }, { produto: 14, quantidade: 3 },
		];
		if (sql.includes('FROM dp_principal.mvto_produtos')) return [{ produto: 10, quantidade: 20 }, { produto: 14, quantidade: 3 }];
		if (sql.includes('dp_principal.cad_orca')) return pedidos || [
			pedido(500, 10, 30), pedido(501, 10, 20, { data: '2026-11-20', situacao: 'FP', pedida: 50, entregue: 30 }),
			pedido(502, 11, 25), pedido(503, 13, 5),
		];
		if (sql.includes('FROM dp_publico.cad_prod')) return [
			{ produto: 10, descricao: 'Parafuso', identificacao_1: 'PF-1', ativo: 'S', grupo: 1, grupo_nome: 'Fixação', custo_medio: 2, ult_custo: 3, unidade_base: 'UN', unidade_saida: 'CX', fator_saida: 10 },
			{ produto: 11, descricao: 'Porca', identificacao_1: '', ativo: 'S', grupo: 1, grupo_nome: 'Fixação', custo_medio: 1, ult_custo: 1.5, unidade_base: 'UN', unidade_saida: 'UN', fator_saida: 1 },
			{ produto: 12, descricao: 'Arruela', identificacao_1: 'AR', ativo: 'N', grupo: 2, grupo_nome: 'Acessórios', custo_medio: 0.5, ult_custo: 0.4, unidade_base: 'UN', unidade_saida: null, fator_saida: null },
			{ produto: 13, descricao: 'Rebite', identificacao_1: '', ativo: 'S', grupo: 2, grupo_nome: 'Acessórios', custo_medio: 4, ult_custo: 4, unidade_base: 'UN', unidade_saida: 'UN', fator_saida: 1 },
		];
		throw new Error(`consulta inesperada: ${sql.slice(0, 80)}`);
	});
}

const porCodigo = (linhas) => Object.fromEntries(linhas.map((l) => [l.produto, l]));

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	planilha.setoresLiberados.mockResolvedValue([
		{ codigo: 1, nome: 'Loja', filial: 1, empresa: 'Matriz', compoe_atual: true, ativo: true },
		{ codigo: 2, nome: 'Assistência', filial: 1, empresa: 'Matriz', compoe_atual: false, ativo: true },
		{ codigo: 5, nome: 'Depósito', filial: 2, empresa: 'Filial', compoe_atual: true, ativo: true },
	]);
	prepararBanco();
});

describe('regra dos pedidos de venda em aberto (compartilhada com o estoque real)', () => {
	test('a entregar na unidade base, com a separada quando maior e o TIPO 5 com sinal trocado', () => {
		expect(pedidosVenda.quantidadeAEntregar('PO')).toBe('IF(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV)) * PO.FATOR_QTDE');
		expect(pedidosVenda.sinal('CO')).toBe("IF(CO.TIPO = '5', -1, 1)");
	});
	test('situações AI, AP e FP; empresa que monta no faturamento não reserva o item em produção', () => {
		const c = pedidosVenda.condicaoItemAberto();
		expect(c).toContain("CO.SITUACAO IN ('AI', 'AP', 'FP')");
		expect(c).toContain("COALESCE(E.MONT_FATUR, 'N') <> 'S' AND PO.APROVADO IN ('A', 'C', 'G', 'P')");
		expect(c).toContain("E.MONT_FATUR = 'S' AND PO.APROVADO IN ('A', 'C', 'G')");
		expect(pedidosVenda.joinEmpresa('dp_principal')).toContain('E.FILIAL = IF(CO.FILIAL > 0, CO.FILIAL, s.FILIAL)');
	});
});

describe('leitura dos filtros', () => {
	test('padrões: hoje, todos os produtos, unidade base, custo médio, agrupado e sem detalhes', () => {
		const f = controller.lerFiltros({});
		expect(f).toMatchObject({ filial: 0, setor: 0, grupos: [], tipo_pedido: 0, texto: '', exibir: 'todos', unidade: 'base', custo: 'medio', agrupar: true, detalhes: false });
		expect(f.data).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});
	test('valores inválidos voltam ao padrão; grupos sem repetidos', () => {
		const f = controller.lerFiltros({ data: '2026-02-30', exibir: 'x', unidade: 'y', custo: 'z', grupos: '3,abc,3,7', agrupar: 'N', detalhes: 'S' });
		expect(f).toMatchObject({ exibir: 'todos', unidade: 'base', custo: 'medio', grupos: [3, 7], agrupar: false, detalhes: true });
		expect(f.data).not.toBe('2026-02-30');
	});
	test('paginação: limite de 500 e -1 para exportar tudo', () => {
		expect(controller.lerPaginacao({ limit: '9999', offset: '10' })).toEqual({ limit: 500, offset: 10 });
		expect(controller.lerPaginacao({ limit: '-1', offset: '10' })).toEqual({ limit: -1, offset: 0 });
	});
	test('setores do relatório: o escolhido, ou os da empresa que compõem o estoque atual; setor não liberado é negado', () => {
		const liberados = [{ codigo: 1, filial: 1, compoe_atual: true }, { codigo: 2, filial: 1, compoe_atual: false }, { codigo: 5, filial: 2, compoe_atual: true }];
		expect(controller.setoresDoRelatorio(liberados, { filial: 0, setor: 0 }).setores.map((s) => s.codigo)).toEqual([1, 5]);
		expect(controller.setoresDoRelatorio(liberados, { filial: 1, setor: 0 }).setores.map((s) => s.codigo)).toEqual([1]);
		expect(controller.setoresDoRelatorio(liberados, { filial: 0, setor: 2 }).setores.map((s) => s.codigo)).toEqual([2]);
		expect(controller.setoresDoRelatorio(liberados, { filial: 2, setor: 1 })).toEqual({ negado: true, setores: [] });
	});
});

describe('cálculo', () => {
	test('estoque na data, a entregar, saldo e custo do saldo; produto sem estoque e sem pedido fica de fora', async () => {
		const { linhas, totais } = await servico.apurar(filtros());
		const l = porCodigo(linhas);
		expect(Object.keys(l).map(Number).sort()).toEqual([10, 11, 12, 13]);
		expect(l[10]).toMatchObject({ estoque: 100, a_entregar: 50, saldo: 50, custo: 2, custo_total: 100, pedidos_qtd: 2, unidade: 'UN' });
		expect(l[11]).toMatchObject({ estoque: 10, a_entregar: 25, saldo: -15, custo_total: -15 });
		expect(l[13]).toMatchObject({ estoque: 0, a_entregar: 5, saldo: -5 });
		expect(l[12]).toMatchObject({ a_entregar: 0, saldo: 40, ativo: false });
		expect(totais).toMatchObject({ produtos: 4, com_pedidos: 3, em_falta: 2, pedidos: 4, a_entregar: 80, custo_total: 85 });
	});
	test('último custo', async () => {
		const { linhas } = await servico.apurar(filtros({ custo: 'ultimo' }));
		expect(porCodigo(linhas)[10]).toMatchObject({ custo: 3, custo_total: 150 });
	});
	test('sem a permissão de custos, custos ficam vazios', async () => {
		const { linhas, totais } = await servico.apurar(filtros({ ver_custos: false }));
		expect(porCodigo(linhas)[10]).toMatchObject({ custo: null, custo_total: null });
		expect(totais.custo_total).toBeNull();
	});
	test('só com pedidos a entregar e só em falta', async () => {
		expect((await servico.apurar(filtros({ exibir: 'com_pedidos' }))).linhas.map((l) => l.produto).sort()).toEqual([10, 11, 13]);
		expect((await servico.apurar(filtros({ exibir: 'falta' }))).linhas.map((l) => l.produto).sort()).toEqual([11, 13]);
	});
	test('padrão de saída divide as quantidades pelo fator; o custo unitário acompanha e o custo do saldo não muda', async () => {
		const { linhas } = await servico.apurar(filtros({ unidade: 'saida' }));
		expect(porCodigo(linhas)[10]).toMatchObject({ unidade: 'CX', fator: 10, estoque: 10, a_entregar: 5, saldo: 5, custo: 20, custo_total: 100 });
		expect(porCodigo(linhas)[12]).toMatchObject({ unidade: 'UN', fator: 1 });
	});
	test('agrupado: ordem do nome do grupo e da descrição, com subtotais por grupo', async () => {
		const { linhas, grupos } = await servico.apurar(filtros());
		expect(linhas.map((l) => l.produto)).toEqual([12, 13, 10, 11]);
		expect(grupos).toEqual([
			expect.objectContaining({ grupo: 2, nome: 'Acessórios', produtos: 2, estoque: 40, a_entregar: 5, saldo: 35 }),
			expect.objectContaining({ grupo: 1, nome: 'Fixação', produtos: 2, estoque: 110, a_entregar: 75, saldo: 35 }),
		]);
	});
	test('sem agrupar: ordem de descrição e sem subtotais', async () => {
		const { linhas, grupos } = await servico.apurar(filtros({ agrupar: false }));
		expect(linhas.map((l) => l.descricao)).toEqual(['Arruela', 'Parafuso', 'Porca', 'Rebite']);
		expect(grupos).toEqual([]);
	});
	test('detalhes: pedidos do produto em ordem de data, na unidade exibida', async () => {
		const { linhas } = await servico.apurar(filtros({ detalhes: true, unidade: 'saida' }));
		const p = porCodigo(linhas)[10].pedidos;
		expect(p.map((x) => x.pedido)).toEqual([501, 500]);
		expect(p[0]).toMatchObject({ situacao: 'FP', pedida: 5, entregue: 3, a_entregar: 2, cliente: 'Cliente Teste' });
		expect((await servico.apurar(filtros())).linhas[0].pedidos).toBeUndefined();
	});
	test('busca por código, identificação ou descrição sem acento', async () => {
		expect((await servico.apurar(filtros({ texto: 'pf-1' }))).linhas.map((l) => l.produto)).toEqual([10]);
		expect((await servico.apurar(filtros({ texto: '13' }))).linhas.map((l) => l.produto)).toEqual([13]);
		db.query.mockClear();
		prepararBanco();
		expect((await servico.apurar(filtros({ texto: 'ARRUÉLA' }))).linhas.map((l) => l.produto)).toEqual([12]);
	});
	test('consultas: movimentos depois da data pelo índice de data, sem cancelados; pedidos em aberto primeiro, até a data e do tipo', async () => {
		await servico.apurar(filtros({ tipo_pedido: 2, grupos: [1] }));
		const sqls = db.query.mock.calls.map(([sql, o]) => ({ sql, r: o.replacements }));
		const mvto = sqls.find((c) => c.sql.includes('mvto_produtos'));
		expect(mvto.sql).toContain('FORCE INDEX (DATA_MVTO)');
		expect(mvto.sql).toMatch(/m\.DATA_MVTO > :data/);
		expect(mvto.sql).toContain("m.CANCELADA = 'N'");
		expect(mvto.sql).toContain('p.GRUPO IN (:grupos)');
		const ped = sqls.find((c) => c.sql.includes('cad_orca'));
		expect(ped.sql).toContain('NO_MERGE(abertos)');
		expect(ped.sql).toContain('CO.DATA_PEDIDO <= :data');
		expect(ped.sql).toContain('CO.TIPO_PEDIDO = :tipo_pedido');
		expect(ped.r).toMatchObject({ setores: [1], data: '2026-12-15', tipo_pedido: 2, situacoes: ['AI', 'AP', 'FP'], grupos: [1] });
	});
	test('base sem o índice de data (erro 1176): repete sem a dica', async () => {
		const original = db.query.getMockImplementation();
		db.query.mockImplementation(async (sql, o) => {
			if (sql.includes('FORCE INDEX')) { const e = new Error('sem índice'); e.original = { errno: 1176 }; throw e; }
			return original(sql, o);
		});
		const { linhas } = await servico.apurar(filtros());
		expect(porCodigo(linhas)[10].estoque).toBe(100);
	});
	test('sem setores não consulta', async () => {
		expect((await servico.apurar(filtros({ setores: [] }))).linhas).toEqual([]);
		expect(db.query).not.toHaveBeenCalled();
	});
});

describe('rotas', () => {
	test('sem a permissão 051.02: 403 com o caminho da liberação', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.index({ query: {}, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('051.02');
		expect(res.corpo.message).toContain('051 - Produtos nos setores');
	});
	test('setor não liberado: 403', async () => {
		const res = resposta();
		await controller.index({ query: { setor: '99' }, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
	});
	test('listagem paginada com totais, subtotais e contexto; sem 009.11 sem custos', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '009.11');
		const res = resposta();
		await controller.index({ query: { data: '2026-12-15', filial: '1', limit: '2' }, userId: 5 }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(4);
		expect(res.corpo.data).toHaveLength(2);
		expect(res.corpo.grupos).toHaveLength(2);
		expect(res.corpo.contexto).toMatchObject({ data: '2026-12-15', filial: 1, ver_custos: false, agrupar: true });
		expect(res.corpo.contexto.setores.map((s) => s.codigo)).toEqual([1]);
		expect(res.corpo.data[0].custo).toBeNull();
		const pedidos = db.query.mock.calls.find(([sql]) => sql.includes('cad_orca'));
		expect(pedidos[1].replacements.setores).toEqual([1]);
	});
	test('opções: empresas dos setores, setores, grupos, tipos de pedido, listas e padrões', async () => {
		db.query.mockImplementation(async (sql) => (sql.includes('cad_pgru') ? [{ codigo: 1, nome: 'Fixação' }] : [{ codigo: 2, nome: 'VENDA' }]));
		const res = resposta();
		await controller.opcoes({ query: {}, userId: 5 }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.empresas).toEqual([{ codigo: 1, nome: 'Matriz' }, { codigo: 2, nome: 'Filial' }]);
		expect(res.corpo.setores).toHaveLength(3);
		expect(res.corpo.grupos).toEqual([{ codigo: 1, nome: 'Fixação' }]);
		expect(res.corpo.tipos_pedido).toEqual([{ codigo: 2, nome: 'VENDA' }]);
		expect(Object.keys(res.corpo.exibir)).toEqual(['todos', 'com_pedidos', 'falta']);
		expect(res.corpo.padroes).toMatchObject({ exibir: 'todos', unidade: 'base', custo: 'medio', agrupar: true, detalhes: false });
		expect(res.corpo.ver_custos).toBe(true);
	});
});
