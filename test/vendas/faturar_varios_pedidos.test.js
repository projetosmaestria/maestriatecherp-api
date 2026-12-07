/*
 * Faturamento de saída, etapa 3 (vários pedidos do mesmo cliente numa nota, decisões de 06/12/2026,
 * docs/faturamento_saida/03_varios_pedidos.md), sem banco:
 *  - regras puras: pedidos que não podem ir juntos, parcelas juntadas, vendedores da nota;
 *  - conferência: 422 de cliente/empresa/transação diferentes, vendedores acima do máximo da série, formas de pagamento
 *    diferentes sem a forma da nota, pedido sem parcelas, limite de 50 pedidos;
 *  - gravação: cad_nf.PEDIDO = 0, um vínculo por pedido (pedidos_nf, itens_ped_fatur), situação de cada pedido,
 *    parcelas refeitas pela forma escolhida, auditoria por pedido e comissões dos pedidos;
 *  - estorno: a exclusão da nota devolve os dois pedidos.
 * Rodar: npx jest test/vendas/faturar_varios_pedidos
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockTr = { CODIGO: 1, NOME: 'VENDA', ENT_SAI: 'S', TIPO: 'V', ATIVA: 'S', PRODUTOS: 'S', SERVICOS: 'S', MOV_ESTOQUE: 'SSSSSSSSSS', GERA_FINANCEIRO: 'S', CENTRO_CUSTO: 10, SETOR: 1, VERIF_SEPAR_PROD: 'N', TOTAL_NF: 'A' };
const mockSerie = { CODIGO: 1, NOME: 'NF', FILIAL: 1, MAX_VEND: 0, MODELO: '55' };
const mockForma = { CODIGO: 3, DESCRICAO: '30/60 dias', NUM_PARCELAS: 2, INTERVALO: 30, DIAS_ENTRADA: 30, ATIVO: 'S' };
const mockBanco = { chamadas: [], carregados: {} };

jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'teste_principal', PUB: () => 'teste_publico', FIN: () => 'teste_financeiro',
	consultar: jest.fn(async (sql, r) => {
		mockBanco.chamadas.push({ sql, r });
		if (/plano_financeiro/.test(sql)) return [{ NOME: 'VENDAS', ATIVO: 'S' }];
		if (/FROM teste_principal\.pro_orca WHERE ORCAMENTO/.test(sql)) return [{ APROVADO: 'A', QUANTIDADE: 10, QTDE_MOV: 10, QTDE_FATURADA: 10, QTDE_SEPARADA: 0 }];
		if (/FROM teste_principal\.ser_orca WHERE ORCAMENTO/.test(sql)) return [];
		if (/FROM teste_principal\.cad_nf WHERE CODIGO/.test(sql)) return [{ VALOR_FRETE: 0 }];
		return [];
	}),
	executar: jest.fn(async (sql, r) => { mockBanco.chamadas.push({ sql, r }); return [0, 1]; }),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), transaction: jest.fn(async (rotina) => rotina({})), define: jest.fn(() => ({})) }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []), define: jest.fn(() => ({})) }));
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn(async (cab) => { mockBanco.cabecalho = cab; return { codigo: 9001 }; }) }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => [{ codigo: 50, contr_lote_serie: 'N' }, { codigo: 60, contr_lote_serie: 'N' }]) }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(async () => ({ ent_sai: 'S', mov_estoque: 'SSSSSSSSSS' })) }));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../services/financeiro/nota_nucleo', () => {
	const real = jest.requireActual('../../services/financeiro/nota_nucleo');
	return {
		...real,
		hojeLocal: () => ({ data: '2026-12-06', hora: '10:00:00', competencia: '12/2026' }),
		numeroDaSerie: jest.fn(async () => ({ numero: 15 })),
		gravarItem: jest.fn(async () => ({ avisos: [] })),
	};
});
jest.mock('../../services/fiscal/tributacao/nota', () => ({ gravarTributos: jest.fn(async () => ({ total: 100, avisos: [] })), colunasDigitadas: jest.fn() }));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ validar: jest.fn(async () => []), listar: jest.fn(async () => []) }));
jest.mock('../../services/estoque/balanco', () => ({ conferirItens: jest.fn(async () => []) }));
jest.mock('../../services/estoque/lotes', () => ({ faturarLotesPedido: jest.fn(async () => 0), estornarLotesPedido: jest.fn(async () => 0) }));
jest.mock('../../services/financeiro/agrupamento', () => ({ comTrava: jest.fn(async (_t, f) => f()) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/nota_saida_nucleo', () => {
	const real = jest.requireActual('../../services/vendas/nota_saida_nucleo/regras');
	return {
		regras: real, colunas: { inserir: jest.fn(async () => 1) },
		gravarTitulosReceber: jest.fn(async (_t, p) => p.parcelas.map((x, i) => ({ codigo: i + 1, parcela: x.parcela, valor: x.valor, vencimento: x.vencimento, documento: `NF-${x.parcela}` }))),
		gravarVendedores: jest.fn(async (_t, _n, v) => v), conferirCredito: jest.fn(async () => null), avisosCredito: () => [],
		datasDeCompra: jest.fn(async () => {}), gerarComissoes: jest.fn(async () => ({ avisos: [] })), ErroCredito: class extends Error {},
	};
});
jest.mock('../../services/vendas/faturar_pedido/dados', () => {
	const real = jest.requireActual('../../services/vendas/faturar_pedido/dados');
	return {
		...real,
		transacao: jest.fn(async () => mockTr), serie: jest.fn(async () => mockSerie), forma: jest.fn(async (c) => (Number(c) === 3 ? mockForma : null)),
		cliente: jest.fn(async () => ({ CODIGO: 2, FIS_JUR: 'J' })), nomesClientes: jest.fn(async () => new Map([[2, 'Cliente Dois'], [8, 'Cliente Oito']])),
		tipoRecebimentoCliente: jest.fn(async () => 0), parcelasSeparadas: jest.fn(async () => false), colunas: jest.fn(async () => new Set(['VALOR_FRETE', 'ERRO_GRAV', 'FORMA_PAGAMENTO'])),
		pedido: jest.fn(async (c) => (mockBanco.carregados[c] ? mockBanco.carregados[c].pedido : null)),
		carregar: jest.fn(async (c) => mockBanco.carregados[c] || null),
	};
});

const { conferirVarios, faturar, listaDePedidos, ErroFaturar } = require('../../services/vendas/faturar_pedido/gravacao');
const regras = require('../../services/vendas/faturar_pedido/regras');
const nucleoSaida = require('../../services/vendas/nota_saida_nucleo');
const nucleo = require('../../services/financeiro/nota_nucleo');
const auditoria = require('../../utils/auditoria');

/** Pedido carregado (formato de dados.carregar). */
const pedido = (codigo, extra = {}) => ({
	pedido: { CODIGO: codigo, TIPO: '1', SITUACAO: 'AI', FILIAL: 1, TRANSACAO: 1, SETOR: 0, CLIENTE: 2, CLIENTE_FINANC: 0, FORMA_PAGAMENTO: 3, VENDEDOR: 3, TOTAL_GERAL: 50, DATA_CADASTRO: '2026-12-01', ...extra.pedido },
	produtos: extra.produtos || [{ SEQUENCIA: 1, PRODUTO: 50, APROVADO: 'A', QUANTIDADE: 10, QTDE_MOV: 0, QTDE_SEPARADA: 0, UNITARIO: 5, DESCONTO: 0, TIPO_PRODUTO: 0 }],
	servicos: [], parcelas: extra.parcelas || [{ CODIGO: codigo * 10, PARCELA: 1, VALOR: 50, VENCIMENTO: '2026-12-30', TIPO_RECEB: 2 }], lotes: [],
	vendedores: extra.vendedores || [3], empresa: {}, parametros: {},
});
const erroDe = async (ds, corpo = {}) => {
	try { await conferirVarios(ds, { serie: 1, ...corpo }, { req: {} }); } catch (e) { return e; }
	return null;
};
const sqls = (re) => mockBanco.chamadas.filter((c) => re.test(c.sql));

beforeEach(() => {
	mockBanco.chamadas = [];
	mockBanco.carregados = {};
	mockSerie.MAX_VEND = 0;
	nucleoSaida.gravarTitulosReceber.mockClear();
	nucleoSaida.gerarComissoes.mockClear();
	nucleoSaida.conferirCredito.mockClear();
	nucleo.numeroDaSerie.mockClear();
	auditoria.registrar.mockClear();
});

describe('regras puras', () => {
	test('cliente, empresa, transação e responsável diferentes', () => {
		const erros = regras.conferirJuncao([
			{ CODIGO: 1, CLIENTE: 2, FILIAL: 1, TRANSACAO: 1 }, { CODIGO: 2, CLIENTE: 8, FILIAL: 2, TRANSACAO: 5, CLIENTE_FINANC: 9 },
		], { clientes: new Map([[2, 'Cliente Dois'], [8, 'Cliente Oito']]) });
		expect(erros).toHaveLength(4);
		expect(erros[0]).toMatch(/mesmo cliente vão na mesma nota: o pedido 2 é do cliente 8 - Cliente Oito e o pedido 1, do cliente 2 - Cliente Dois/);
		expect(erros[1]).toMatch(/mesma empresa/);
		expect(erros[2]).toMatch(/mesma transação/);
		expect(erros[3]).toMatch(/mesmo responsável financeiro/);
		expect(regras.conferirJuncao([{ CODIGO: 1, CLIENTE: 2 }])).toEqual([]);
	});

	test('parcelas da mesma forma juntadas pela posição, com o vencimento mais distante', () => {
		const juntas = regras.juntarParcelas([
			{ parcelas: [{ VALOR: 50, VENCIMENTO: '2026-12-30', TIPO_RECEB: 0 }, { VALOR: 50, VENCIMENTO: '2027-01-29', TIPO_RECEB: 2 }] },
			{ parcelas: [{ VALOR: 30, VENCIMENTO: '2027-01-02', TIPO_RECEB: 2 }, { VALOR: 30, VENCIMENTO: '2027-02-01', TIPO_RECEB: 2 }], deslocarDias: 1 },
		]);
		expect(juntas).toEqual([
			{ CODIGO: 0, PARCELA: 1, VALOR: 80, VENCIMENTO: '2027-01-03', TIPO_RECEB: 2 },
			{ CODIGO: 0, PARCELA: 2, VALOR: 80, VENCIMENTO: '2027-02-02', TIPO_RECEB: 2 },
		]);
	});

	test('vendedores da nota sem repetir e tipo de recebimento comum', () => {
		expect(regras.vendedoresDaNota([[3, 4], [4, 5], []])).toEqual([3, 4, 5]);
		expect(regras.tipoRecebimentoComum([[{ VALOR: 1, TIPO_RECEB: 2 }], [{ VALOR: 1, TIPO_RECEB: 2 }]])).toBe(2);
		expect(regras.tipoRecebimentoComum([[{ VALOR: 1, TIPO_RECEB: 2 }], [{ VALOR: 1, TIPO_RECEB: 3 }]])).toBe(0);
	});
});

describe('conferência', () => {
	test('pedidos do mesmo cliente: devolve os itens de cada pedido e os vendedores de todos', async () => {
		const c = await conferirVarios([pedido(701), pedido(702, { vendedores: [4] })], { serie: 1, itens: [{ pedido: 702, tipo: 'P', sequencia: 1, quantidade: 4 }] }, { req: {} });
		expect(c.pedidos.map((x) => x.produtos[0].quantidade)).toEqual([10, 4]);
		expect(c.pedidos[1].produtos[0].rotulo).toMatch(/^Pedido 702, item 1/);
		expect(c.vendedores).toEqual([3, 4]);
		expect(c.forma).toBeNull();
	});

	test('422 com cliente, empresa e transação diferentes', async () => {
		const e = await erroDe([pedido(701), pedido(702, { pedido: { CLIENTE: 8, FILIAL: 2, TRANSACAO: 5 } })]);
		expect(e).toBeInstanceOf(ErroFaturar);
		expect(e.status).toBe(422);
		const t = e.erros.join(' | ');
		expect(t).toMatch(/mesmo cliente vão na mesma nota: o pedido 702 é do cliente 8 - Cliente Oito/);
		expect(t).toMatch(/mesma empresa/);
		expect(t).toMatch(/mesma transação/);
	});

	test('vendedores acima do máximo da série: 422; série sem máximo não limita', async () => {
		mockSerie.MAX_VEND = 2;
		const ds = [pedido(701, { vendedores: [3, 4] }), pedido(702, { vendedores: [5] })];
		const e = await erroDe(ds);
		expect(e.erros.join(' ')).toMatch(/3 vendedores diferentes e a série NF aceita no máximo 2/);
		mockSerie.MAX_VEND = 0;
		await expect(conferirVarios(ds, { serie: 1 }, { req: {} })).resolves.toBeTruthy();
	});

	test('formas de pagamento diferentes sem a forma da nota: 422; com a forma, refaz as parcelas', async () => {
		const ds = [pedido(701), pedido(702, { pedido: { FORMA_PAGAMENTO: 1 } })];
		const e = await erroDe(ds);
		expect(e.erros.join(' ')).toMatch(/formas de pagamento diferentes: escolha a forma de pagamento da nota/);
		const c = await conferirVarios(ds, { serie: 1, forma_pagamento: 3 }, { req: {} });
		expect(c.forma.CODIGO).toBe(3);
		expect(c.tipoRecebimento).toBe(2);
	});

	test('forma inexistente e tipo de recebimento que falta: 422', async () => {
		const ds = [pedido(701, { parcelas: [{ VALOR: 50, VENCIMENTO: '2026-12-30', TIPO_RECEB: 2 }] }), pedido(702, { pedido: { FORMA_PAGAMENTO: 1 }, parcelas: [{ VALOR: 50, VENCIMENTO: '2026-12-30', TIPO_RECEB: 4 }] })];
		let e = await erroDe(ds, { forma_pagamento: 99 });
		expect(e.erros.join(' ')).toMatch(/forma de pagamento 99 não existe/);
		e = await erroDe(ds, { forma_pagamento: 3 });
		expect(e.erros.join(' ')).toMatch(/Escolha o tipo de recebimento/);
		await expect(conferirVarios(ds, { serie: 1, forma_pagamento: 3, tipo_recebimento: 4 }, { req: {} })).resolves.toBeTruthy();
	});

	test('pedido sem parcelas com a mesma forma: 422 com o pedido', async () => {
		const e = await erroDe([pedido(701), pedido(702, { parcelas: [] })]);
		expect(e.erros.join(' ')).toMatch(/Pedido 702: não tem parcelas a faturar/);
	});

	test('pedido não aprovado e pedido sem nada a faturar entram na lista com o código', async () => {
		const e = await erroDe([pedido(701, { pedido: { SITUACAO: 'EA' } }), pedido(702, { produtos: [{ SEQUENCIA: 1, PRODUTO: 50, APROVADO: 'A', QUANTIDADE: 10, QTDE_MOV: 10 }] })]);
		const t = e.erros.join(' | ');
		expect(t).toMatch(/Pedido 701: O pedido está na situação EA/);
		expect(t).toMatch(/Pedido 702: Nada a faturar/);
	});

	test('limite de 50 pedidos por nota', () => {
		const lista = Array.from({ length: 51 }, (_, i) => i + 1);
		expect(() => listaDePedidos(lista)).toThrow(/até 50 pedidos/);
		try { listaDePedidos(lista); } catch (e) { expect(e.status).toBe(422); }
		expect(listaDePedidos([3, 3, 4])).toEqual([3, 4]);
	});
});

describe('gravação', () => {
	test('dois pedidos numa nota: PEDIDO = 0, vínculos e situação de cada pedido, auditoria e comissões', async () => {
		mockBanco.carregados = { 701: pedido(701), 702: pedido(702, { vendedores: [4], produtos: [{ SEQUENCIA: 2, PRODUTO: 60, APROVADO: 'A', QUANTIDADE: 10, QTDE_MOV: 0, QTDE_SEPARADA: 0, UNITARIO: 5, DESCONTO: 0, TIPO_PRODUTO: 0 }] }) };
		const r = await faturar([702, 701], { transacao: 1, serie: 1 }, { req: { userId: 3 } });
		expect(mockBanco.cabecalho.pedido).toBe(0);
		expect(nucleo.numeroDaSerie).toHaveBeenCalledWith(expect.objectContaining({ pedido: 0 }), expect.anything());
		const vinculos = sqls(/INSERT IGNORE INTO teste_principal\.pedidos_nf/).map((x) => x.r.pedido);
		expect(vinculos).toEqual([701, 702]);
		const itens = sqls(/INSERT INTO teste_principal\.itens_ped_fatur/).map((x) => `${x.r.pedido}:${x.r.seq}:${x.r.q}`);
		expect(itens).toEqual(['701:1:10', '702:2:10']);
		expect(sqls(/UPDATE teste_principal\.cad_orca SET SITUACAO/).map((x) => x.r.pedido)).toEqual([701, 702]);
		expect(r.pedidos).toEqual([{ pedido: 701, situacao: 'FI', situacao_separacao: 'N' }, { pedido: 702, situacao: 'FI', situacao_separacao: 'N' }]);
		expect(nucleoSaida.gravarVendedores).toHaveBeenCalledWith(expect.anything(), 9001, [3, 4]);
		// Parcelas da mesma forma juntadas: 50 + 50 numa parcela, total da nota 100
		const [, titulos] = nucleoSaida.gravarTitulosReceber.mock.calls[0];
		expect(titulos.parcelas).toEqual([expect.objectContaining({ parcela: 1, valor: 100, vencimento: '2026-12-30', origem: 0 })]);
		expect(titulos.historico).toBe('(Contr./Ped.: 701, 702)');
		expect(nucleoSaida.conferirCredito).toHaveBeenCalledTimes(1);
		expect(nucleoSaida.conferirCredito.mock.calls[0][0].entrada).toMatchObject({ pedidos: [701, 702], total: 100, vendedores: [3, 4] });
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar.mock.calls[0][1].descricao).toMatch(/junto com o\(s\) pedido\(s\) 702/);
		expect(nucleoSaida.gerarComissoes).toHaveBeenCalledWith(expect.objectContaining({ notas: [9001] }));
	});

	test('formas diferentes: parcelas refeitas pela forma escolhida a partir de hoje e a forma gravada na nota', async () => {
		mockBanco.carregados = { 701: pedido(701), 702: pedido(702, { pedido: { FORMA_PAGAMENTO: 1 } }) };
		const r = await faturar([701, 702], { transacao: 1, serie: 1, forma_pagamento: 3 }, { req: { userId: 3 } });
		const [, titulos] = nucleoSaida.gravarTitulosReceber.mock.calls[0];
		expect(titulos.parcelas.map((x) => [x.parcela, x.valor, x.vencimento, x.tipo_recebimento])).toEqual([[1, 50, '2027-01-05', 2], [2, 50, '2027-02-04', 2]]);
		expect(sqls(/UPDATE teste_principal\.cad_nf SET/)[0].r.FORMA_PAGAMENTO).toBe(3);
		expect(r.avisos.join(' ')).toMatch(/refeitas pela forma de pagamento 30\/60 dias/);
	});

	test('um pedido só continua como na etapa 1 (PEDIDO = código do pedido)', async () => {
		mockBanco.carregados = { 701: pedido(701) };
		await faturar(701, { transacao: 1, serie: 1 }, { req: { userId: 3 } });
		expect(mockBanco.cabecalho.pedido).toBe(701);
		expect(nucleo.numeroDaSerie).toHaveBeenCalledWith(expect.objectContaining({ pedido: 701 }), expect.anything());
	});

	test('pedido da lista que não existe: 404 com o código', async () => {
		mockBanco.carregados = { 701: pedido(701) };
		await expect(faturar([701, 799], { serie: 1 }, { req: {} })).rejects.toMatchObject({ status: 404, message: 'Pedido 799 não encontrado.' });
	});
});
