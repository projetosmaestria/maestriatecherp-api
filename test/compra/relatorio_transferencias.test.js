/*
 * Testes do Relatório de transferências (services/estoque/relatorio_transferencias.js e
 * controllers/compra/relatorio_transferencias.js), sem banco: filtros e ordem do desktop (RelMvtoInterno.pas), valor
 * pelo custo médio ou pelo preço da tabela na unidade base, produtos por movimentação, totais, permissões 052.01,
 * 053.08 e 053.09, tabela não liberada, limite da exportação e visibilidade das telas de Requisições e de Transferências.
 * Dados fictícios. Rodar: npx jest test/compra/relatorio_transferencias
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: jest.fn((v) => v), ehSupervisor: jest.fn(() => false) }));
jest.mock('../../controllers/compra/requisicoes', () => ({ condicaoVisivelDosDoisTipos: jest.fn(async () => '(VISIVEL)') }));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/estoque/relatorio_transferencias');
const controller = require('../../controllers/compra/relatorio_transferencias');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const PERIODO = { data_inicial: '2026-11-01', data_final: '2026-11-30' };
const movBanco = (extra = {}) => ({
	codigo: 501, tipo: 'T', situacao: 'E', data_mov: '2026-11-10', data_efetuacao: '2026-11-11', requerente: 7, requerente_nome: 'Ana Exemplo',
	responsavel: 8, responsavel_nome: 'Bruno Teste', origem: 1, origem_nome: 'Depósito Exemplo', destino: 2, destino_nome: 'Loja Modelo',
	centro_custo: 0, centro_custo_nome: null, historico: ' Reposição ', pedido: 0, producao: 0, ...extra,
});
const itemBanco = (extra = {}) => ({
	codigo: 501, item: 1, produto: 90, quantidade: '2.0000000', unidade: 'CX', fator: '12', unitario: '1.5000000', descricao: 'Parafuso Exemplo',
	referencia: 'REF-90', codigo_barras: '7890000000001', ...extra,
});
const banco = (...respostas) => { respostas.forEach((r) => db.query.mockResolvedValueOnce(r)); };
const sqlDa = (n) => db.query.mock.calls[n][0];
const replDa = (n) => db.query.mock.calls[n][1].replacements;

beforeEach(() => {
	jest.clearAllMocks();
	db.query.mockReset();
	helper.verificarPermissao.mockResolvedValue(true);
	helper.verificarDecodificarPk.mockImplementation((v) => v);
	helper.ehSupervisor.mockReturnValue(false);
	filiais.condicao.mockResolvedValue('');
});

describe('filtros (desktop RelMvtoInterno)', () => {
	test('WHERE com tipo, período, situações e os códigos escolhidos', () => {
		const { where, repl } = servico.montarFiltro({ ...PERIODO, tipos: ['T'], situacoes: ['A', 'R'], requerente: 7, origem: 1, destino: 2, centro_custo: 3, condicaoVisivel: ' AND (VISIVEL)' });
		expect(where).toMatch(/r\.TIPO_MOV IN \(:tipos\) AND r\.DATA_MOV >= :data_inicial AND r\.DATA_MOV <= :data_final AND r\.SITUACAO IN \(:situacoes\)/);
		expect(where).toMatch(/r\.REQUERENTE = :requerente.*r\.ORIGEM = :origem.*r\.DESTINO = :destino.*r\.CENTRO_CUSTO = :centro_custo/);
		expect(where.endsWith(' AND (VISIVEL)')).toBe(true);
		expect(repl).toEqual({ tipos: ['T'], ...PERIODO, situacoes: ['A', 'R'], requerente: 7, origem: 1, destino: 2, centro_custo: 3 });
	});

	test('lerFiltros: transferências por padrão, todos os tipos, situação inválida, período obrigatório', () => {
		expect(controller.lerFiltros({ ...PERIODO }).tipos).toEqual(['T']);
		expect(controller.lerFiltros({ ...PERIODO, tipo: 'todos' }).tipos).toEqual(['T', 'Q']);
		expect(controller.lerFiltros({ ...PERIODO, tipo: 'q', situacao: 'a,e,a' })).toMatchObject({ tipos: ['Q'], situacoes: ['A', 'E'] });
		expect(() => controller.lerFiltros({ ...PERIODO, tipo: 'Z' })).toThrow(/Tipo de movimento inválido/);
		expect(() => controller.lerFiltros({ ...PERIODO, situacao: 'Z' })).toThrow(/Situação inválida: Z/);
		expect(() => controller.lerFiltros({ data_inicial: '2026-11-01' })).toThrow(/Informe a data inicial e a data final/);
		expect(() => controller.lerFiltros({ data_inicial: '2026-12-01', data_final: '2026-11-01' })).toThrow(/não pode ser depois/);
		expect(() => controller.lerFiltros({ data_inicial: '2026-02-30', data_final: '2026-03-01' })).toThrow(/Informe/);
	});

	test('códigos codificados das buscas (COD_HASHED) são decodificados', () => {
		helper.verificarDecodificarPk.mockImplementation((v) => (v === 'abc' ? '7' : v));
		expect(controller.lerFiltros({ ...PERIODO, requerente: 'abc', origem: 'x' })).toMatchObject({ requerente: 7, origem: 0 });
	});
});

describe('ordem de produção e pedido', () => {
	test('filtros: OP, só com OP e pedido', () => {
		let f = servico.montarFiltro(controller.lerFiltros({ ...PERIODO, com_producao: '1' }));
		expect(f.where).toContain('r.PRODUCAO_ID > 0');
		f = servico.montarFiltro(controller.lerFiltros({ ...PERIODO, producao: '1001', com_producao: '1', pedido: '55' }));
		expect(f.where).toMatch(/r\.PRODUCAO_ID = :producao AND r\.PEDIDO_ID = :pedido/);
		expect(f.where).not.toContain('PRODUCAO_ID > 0');
		expect(f.repl).toMatchObject({ producao: 1001, pedido: 55 });
	});

	test('com OP ou pedido o período é opcional; "só com OP" não basta', () => {
		const f = servico.montarFiltro(controller.lerFiltros({ producao: '1001' }));
		expect(f.where).not.toContain('DATA_MOV');
		expect(f.repl).toEqual({ tipos: ['T'], producao: 1001 });
		expect(servico.montarFiltro(controller.lerFiltros({ pedido: '55', data_inicial: '2026-11-01' })).where).toMatch(/DATA_MOV >= :data_inicial AND r\.PEDIDO_ID/);
		expect(() => controller.lerFiltros({ com_producao: '1' })).toThrow(/Informe a data inicial/);
		expect(() => controller.lerFiltros({ producao: '1001', data_inicial: '2026-12-01', data_final: '2026-11-01' })).toThrow(/não pode ser depois/);
	});

	test('código ou data ilegível é recusado, nunca vira "sem filtro"', () => {
		expect(() => controller.lerFiltros({ ...PERIODO, producao: 'abc' })).toThrow(/Ordem de produção inválid/);
		expect(() => controller.lerFiltros({ ...PERIODO, pedido: '-3' })).toThrow(/Pedido inválid/);
		expect(() => controller.lerFiltros({ producao: '1001', data_inicial: '2026-02-30' })).toThrow(/Data inicial inválida/);
	});

	test('cada linha traz o produto da OP; OP excluída fica só com o número', async () => {
		banco([movBanco({ producao: 1001, pedido: 55 }), movBanco({ codigo: 502, producao: 9 }), movBanco({ codigo: 503 })],
			[{ codigo: 1001, cod_producao: ' 0001001 ', produto: 90, descricao: 'Mesa Exemplo' }]);
		const l = await servico.listar({ ...PERIODO, tipos: ['T'] });
		expect(sqlDa(1)).toContain('dp_producao.producoes p');
		expect(replDa(1)).toEqual({ ops: [1001, 9] });
		expect(l[0]).toMatchObject({ producao: 1001, producao_codigo: '0001001', producao_produto: 90, producao_descricao: 'Mesa Exemplo', pedido: 55 });
		expect(l[1]).toMatchObject({ producao: 9, producao_produto: 0, producao_descricao: '' });
		expect(l[2]).toMatchObject({ producao: 0, producao_descricao: '' });
	});

	test('sem o banco de produção, o relatório sai com o número da OP', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => {});
		db.query.mockResolvedValueOnce([movBanco({ producao: 1001 })]).mockRejectedValueOnce(new Error('sem banco'));
		expect(await servico.listar({ ...PERIODO, tipos: ['T'] })).toMatchObject([{ producao: 1001, producao_descricao: '' }]);
		console.error.mockRestore();
	});
});

describe('consulta', () => {
	test('ordem do desktop (situação, data do movimento, efetivação, código) e linha normalizada', async () => {
		banco([movBanco()]);
		const [l] = await servico.listar({ ...PERIODO, tipos: ['T'] }, { offset: 50, limit: 50 });
		expect(sqlDa(0)).toMatch(/ORDER BY r\.SITUACAO, r\.DATA_MOV, r\.DATA_EFETUACAO, r\.CODIGO LIMIT 50 OFFSET 50$/);
		expect(sqlDa(0)).toContain('dp_principal.movinterno r');
		expect(l).toMatchObject({ codigo: 501, tipo_texto: 'Transferência', situacao_texto: 'Efetuada', historico: 'Reposição', centro_custo_nome: '' });
	});

	test('produtos com o custo na unidade base: quantidade × fator × custo', async () => {
		banco([itemBanco(), itemBanco({ item: 2, produto: 91, unidade: 'UN', fator: '1', quantidade: '3', unitario: '10' })]);
		const [l] = await servico.comProdutos([servico.linha(movBanco())], { modo: 'custo' });
		expect(sqlDa(0)).toContain('pm.CUSTO unitario');
		expect(sqlDa(0)).toContain('unid_prod u ON u.PRODUTO = pm.PRODUTO AND u.SIGLA = pm.UNIDADE');
		expect(l.produtos[0]).toMatchObject({ produto: 90, quantidade: 2, unidade: 'CX', fator: 12, unitario: 1.5, total: 36 });
		expect(l).toMatchObject({ total_itens: 2, total_valor: 66 });
	});

	test('preço de venda pela tabela escolhida; sem valor, unitário e total vêm nulos', async () => {
		banco([itemBanco()]);
		await servico.produtos([501], { modo: 'preco', tabela: 4 });
		expect(sqlDa(0)).toContain('prod_tabprecos pt ON pt.TABELA = :tabela AND pt.PRODUTO = pm.PRODUTO');
		expect(replDa(0)).toEqual({ codigos: [501], tabela: 4 });
		banco([itemBanco()]);
		const mapa = await servico.produtos([501], { modo: 'nenhum' });
		expect(mapa.get(501)[0]).toMatchObject({ unitario: null, total: null });
	});

	test('totais do filtro inteiro: movimentações, itens e valor arredondado', async () => {
		banco([{ movimentos: 3 }], [{ itens: 7, valor: '10.005' }]);
		const t = await servico.totalizar({ ...PERIODO, tipos: ['T'] }, { modo: 'custo' });
		expect(sqlDa(1)).toMatch(/WHERE pm\.CODIGO IN \(SELECT r\.CODIGO FROM/);
		expect(t).toEqual({ movimentos: 3, itens: 7, valor: 10.01 });
		banco([{ movimentos: 3 }], [{ itens: 7, valor: null }]);
		expect((await servico.totalizar({ ...PERIODO, tipos: ['T'] })).valor).toBeNull();
	});

	test('tabelas de preço: as do vendedor; supervisor todas', async () => {
		banco([{ codigo: 2, descricao: ' Varejo ' }]);
		expect(await servico.tabelasDePreco(7, false)).toEqual([{ codigo: 2, descricao: 'Varejo' }]);
		expect(sqlDa(0)).toContain('tabprecos_vendedor tv WHERE tv.VENDEDOR = :usuario');
		banco([]);
		await servico.tabelasDePreco(7, true);
		expect(sqlDa(1)).not.toContain('tabprecos_vendedor');
	});
});

describe('controller', () => {
	test('sem a 052.01: 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.index({ query: { ...PERIODO }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '052.01' });
		expect(res.corpo.message).toContain('052 - Relatório &gt; Acessar');
		expect(db.query).not.toHaveBeenCalled();
	});

	test('custo sem a 053.08: 403', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => p !== '053.08');
		const res = resposta();
		await controller.index({ query: { ...PERIODO, valor: 'custo' }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('053.08');
	});

	test('preço: exige tabela liberada ao usuário', async () => {
		let res = resposta();
		await controller.index({ query: { ...PERIODO, valor: 'preco' }, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		banco([{ codigo: 2, descricao: 'Varejo' }]);
		res = resposta();
		await controller.index({ query: { ...PERIODO, valor: 'preco', tabela: '9' }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/não liberada/);
	});

	test('lista com produtos, totais e a visibilidade das telas de Requisições e de Transferências', async () => {
		banco([{ movimentos: 1 }], [{ itens: 1, valor: '36' }], [movBanco()], [itemBanco()]);
		const res = resposta();
		await controller.index({ query: { ...PERIODO, tipo: 'todos', produtos: '1', valor: 'custo', limit: '25' }, userId: 1 }, res);
		expect(res.statusCode).toBe(200);
		expect(sqlDa(0)).toContain(' AND (VISIVEL)');
		expect(res.corpo).toMatchObject({ total: 1, valor: 'custo', totais: { movimentos: 1, itens: 1, valor: 36 } });
		expect(res.corpo.data[0]).toMatchObject({ codigo: 501, total_valor: 36, produtos: [{ produto: 90, total: 36 }] });
	});

	test('exportação acima do limite: 422 pedindo período menor', async () => {
		banco([{ movimentos: controller.LIMITE_EXPORTACAO + 1 }], [{ itens: 0, valor: null }]);
		const res = resposta();
		await controller.index({ query: { ...PERIODO, limit: '-1' }, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/período menor/);
	});

	test('erro do banco: 500 com mensagem amigável', async () => {
		db.query.mockRejectedValueOnce(new Error('falhou'));
		jest.spyOn(console, 'error').mockImplementation(() => {});
		const res = resposta();
		await controller.index({ query: { ...PERIODO }, userId: 1 }, res);
		expect(res.statusCode).toBe(500);
		expect(res.corpo.message).toMatch(/Não foi possível montar o relatório/);
		console.error.mockRestore();
	});

	test('opções: setores das empresas liberadas, centros, valores permitidos e tabelas só com a 053.09', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => p !== '053.09');
		filiais.condicao.mockResolvedValue(' AND s.FILIAL IN (1)');
		// As duas consultas correm juntas (Promise.all): responde pelo SQL, não pela ordem
		db.query.mockImplementation(async (sql) => (sql.includes('.setores s') ? [{ codigo: 1, nome: 'Depósito', filial: 1, ativo: 'S' }] : [{ codigo: 3, nome: 'Produção', ativo: 'S' }]));
		const res = resposta();
		await controller.opcoes({ query: {}, userId: 1 }, res);
		expect(res.corpo).toMatchObject({ pode_custo: true, pode_preco: false, tabelas: [], setores: [{ codigo: 1 }], centros_custo: [{ codigo: 3 }] });
		expect(res.corpo.situacoes.map((s) => s.codigo)).toEqual(['A', 'R', 'E', 'C', 'X']);
		expect(db.query.mock.calls.some(([sql]) => sql.includes('s.FILIAL IN (1)'))).toBe(true);
	});
});
