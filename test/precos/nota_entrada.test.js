/*
 * Custos pela nota de entrada de compra (services/precos/nota_entrada.js), sem banco: último custo com desconto e fator
 * da unidade, regras da transação (CUSTO, ALT_ULT_CUSTO, pergunta), bloqueados, for_prod, custo zerado, e desfazer na
 * exclusão só quando o custo ainda é o da nota.
 * Rodar: npx jest test/precos/nota_entrada
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockB = {};
jest.mock('../../databases/sq_principal', () => ({}));
jest.mock('../../services/precos/banco', () => ({
	PUB: () => 'pub', PRI: () => 'pri', XLOG: () => 'xlog',
	consultar: jest.fn(async (sql) => {
		if (/FROM pub\.cad_prod/.test(sql)) return [{ ...mockB.produto }];
		if (/parametros/.test(sql)) return [{ INDICE: mockB.indice }];
		if (/for_prod/.test(sql)) return mockB.temFornecedor ? [{ CODIGO: 1 }] : [];
		if (/historico_custo_produto/.test(sql)) return mockB.historico;
		if (/log_alteracao/.test(sql)) return mockB.log;
		if (/DISTINCT PRODUTO/.test(sql)) return [{ p: 50 }];
		return [];
	}),
	executar: jest.fn(async () => 1),
	colunas: jest.fn(async (b, t) => new Set(t === 'cad_nf' ? ['ATUALIZAR_CUSTO_MEDIO'] : ['DATA', 'FATURAMENTO_ID', 'VALOR_CUSTO_MEDIO_NOVO'])),
}));
jest.mock('../../services/precos/tabelas', () => ({
	contexto: jest.fn(async () => ({ produto: { codigo: 50, custo: Number(mockB.produto.CUSTO_MEDIO), ultCusto: 0 }, linhas: [{ TABELA: 1, PRECO: 20 }], composicao: {}, indice: 1 })),
	recalcular: jest.fn(() => mockB.novas), semZerarPreco: jest.requireActual('../../services/precos/tabelas').semZerarPreco, gravar: jest.fn(async () => 1), registrarLog: jest.fn(async () => {}), dataTexto: () => '',
}));
jest.mock('../../services/precos/custo_medio', () => ({
	novoCustoPelaUltimaCompra: jest.fn(async () => mockB.calculo), gravarCusto: jest.fn(async () => 1),
	atualizarCompostos: jest.fn(async () => ({ atualizados: [] })), excluirHistorico: jest.fn(async () => 1),
}));
jest.mock('../../services/estoque/movimento', () => ({ atualizarCustoProdutoNota: jest.fn(async () => {}) }));

const banco = require('../../services/precos/banco');
const estoque = require('../../services/estoque/movimento');
const tabelas = require('../../services/precos/tabelas');
const custo = require('../../services/precos/custo_medio');
const ne = require('../../services/precos/nota_entrada');

const T = { tipo: 'C', ent_sai: 'E', custo: 'P', alt_ult_custo: 'S' };
const ITEM = { produtoId: 50, quantidade: 10, unitario: 24, desconto: 24, unid: { fatorQtde: 12, fatorVal: 12 } };
const aplicar = (extra = {}) => ne.aplicar({ nota: 777, itens: [ITEM], transacao: T, fornecedor: 9, dataEntrada: '2026-12-22', bloqueados: [], ...extra }, { transaction: {}, usuario: 3 });
const sqls = (re) => banco.executar.mock.calls.filter(([s]) => re.test(s));
const medios = () => custo.gravarCusto.mock.calls.map(([d]) => d).filter((d) => d.custoMedio !== undefined);

beforeEach(() => {
	jest.clearAllMocks();
	Object.assign(mockB, {
		produto: { CODIGO: 50, DESCRICAO: 'TINTA', INDEXADO: 'N', CUSTO_MEDIO: '2.0000000', ULT_CUSTO: '1.5000000', ULT_COMPRA: '2026-01-05', ULT_FORNECEDOR: 4, ULT_FATUR: 600 },
		indice: 0, novas: [], temFornecedor: false, historico: [], log: [], calculo: { custoAtual: 2, novoCusto: 1.9, compra: { chave: 777 }, componentes: {}, estoque: 5 },
	});
});

test('último custo: unitário menos o desconto, na unidade base', () => {
	expect(ne.ultimoCustoDoItem(ITEM, 12)).toBeCloseTo(1.8, 6); // (24 − 2,40) ÷ 12
	expect(ne.ultimoCustoDoItem({ quantidade: 3, unitario: 10 })).toBe(10);
});

test('compra: último custo, última compra, fornecedor do produto, custo médio com histórico, preços e item da nota', async () => {
	const r = await aplicar();
	expect(custo.gravarCusto.mock.calls[0][0]).toEqual({ produto: 50, ultCusto: 1.8 });
	expect(sqls(/cad_prod SET ULT_COMPRA/)[0][1]).toMatchObject({ data: '2026-12-22', nota: 777, fornecedor: 9 });
	expect(sqls(/INSERT INTO pri\.for_prod/)[0][1]).toMatchObject({ fornecedor: 9, produto: 50, custo: 1.8 });
	expect(custo.novoCustoPelaUltimaCompra.mock.calls[0][1]).toMatchObject({ custoDoCadastro: true });
	expect(medios()).toEqual([{ produto: 50, custoMedio: 1.9, historico: { DATA: '2026-12-22', FATURAMENTO_ID: 777, VALOR_CUSTO_MEDIO_NOVO: 1.9 } }]);
	expect(tabelas.gravar.mock.calls[0][2]).toMatchObject({ origem: 'FE', chave: 777, usuario: 3 });
	expect(custo.atualizarCompostos).toHaveBeenCalledTimes(1);
	expect(estoque.atualizarCustoProdutoNota.mock.calls).toEqual([[{ faturamento: 777, produto: 50, indice: 1 }, { transaction: {} }]]);
	expect(sqls(/mvto_produtos/)).toHaveLength(0); // mvto_produtos só pela rotina de estoque
	expect(r).toMatchObject({ avisos: [], produtos: [{ produto: 50, medio: true, antes: { custo_medio: 2, ult_fatur: 600 } }] });
});

test('fornecedor que já é do produto só é atualizado', async () => {
	mockB.temFornecedor = true;
	await aplicar();
	expect(sqls(/UPDATE pri\.for_prod/)).toHaveLength(1);
	expect(sqls(/INSERT INTO pri\.for_prod/)).toHaveLength(0);
});

test('produto repetido na nota: um cálculo só, último custo do último item', async () => {
	await aplicar({ itens: [ITEM, { ...ITEM, unitario: 36, desconto: 0 }] });
	expect(custo.novoCustoPelaUltimaCompra).toHaveBeenCalledTimes(1);
	expect(custo.gravarCusto.mock.calls[0][0].ultCusto).toBe(3);
});

test('produto indexado: último custo ÷ índice', async () => {
	mockB.produto.INDEXADO = 'S'; mockB.indice = 2;
	await aplicar();
	expect(custo.gravarCusto.mock.calls[0][0].ultCusto).toBeCloseTo(0.9, 6);
	expect(estoque.atualizarCustoProdutoNota.mock.calls[0][0]).toMatchObject({ indice: 2 });
});

test.each([
	['transação que não atualiza o custo', { transacao: { ...T, custo: 'N' } }],
	['custo manual', { transacao: { ...T, custo: 'M' } }],
	['produto bloqueado pela nota', { bloqueados: [50] }],
	['usuário respondeu que não atualiza', { atualizarMedio: false }],
])('%s: sem custo médio, mas com último custo e o log', async (_, extra) => {
	await aplicar(extra);
	expect(medios()).toHaveLength(0);
	expect(estoque.atualizarCustoProdutoNota).not.toHaveBeenCalled();
	expect(custo.gravarCusto).toHaveBeenCalledTimes(1);
	expect(tabelas.registrarLog).toHaveBeenCalledTimes(1);
});

test('ALT_ULT_CUSTO = N: não mexe no último custo, só na última compra', async () => {
	await aplicar({ transacao: { ...T, custo: 'N', alt_ult_custo: 'N' } });
	expect(custo.gravarCusto).not.toHaveBeenCalled();
	expect(sqls(/cad_prod SET ULT_COMPRA/)).toHaveLength(1);
});

test.each([['devolução', { ...T, tipo: 'D' }], ['saída', { ...T, ent_sai: 'S' }], ['outra', { ...T, tipo: 'O' }]])('%s: não mexe em nada', async (_, transacao) => {
	expect(await aplicar({ transacao })).toEqual({ produtos: [], avisos: [] });
	expect(banco.executar).not.toHaveBeenCalled();
});

test('custo calculado zerado ou de outra nota: mantém o custo e avisa', async () => {
	mockB.calculo = { ...mockB.calculo, novoCusto: 0 };
	expect((await aplicar()).avisos[0]).toMatch(/ficou zerado/);
	mockB.calculo = { ...mockB.calculo, novoCusto: 5, compra: { chave: 1 } };
	expect((await aplicar()).avisos[0]).toMatch(/não está cadastrada na empresa/);
	expect(medios()).toHaveLength(0);
});

test('pergunta do custo médio: só vale quando a transação pergunta; sem resposta atualiza', () => {
	const pergunta = { ...T, perguntar_atualizar_custo_medio: 'S' };
	expect(ne.querAtualizarMedio(T, 'N')).toBe(true);
	expect(ne.querAtualizarMedio(pergunta, undefined)).toBe(true);
	expect(ne.querAtualizarMedio(pergunta, 'S')).toBe(true);
	expect(ne.querAtualizarMedio(pergunta, 'N')).toBe(false);
	expect(ne.querAtualizarMedio(pergunta, false)).toBe(false);
});

const campos = (extra = []) => [{ REGISTRO_ID: '50', ALTERACOES: JSON.stringify([
	{ campo: 'custo_medio', de: '2', para: '1.9' }, { campo: 'ult_custo', de: '1.5', para: '1.8' }, { campo: 'ult_compra', de: '2026-01-05', para: '2026-12-22' },
	{ campo: 'ult_fornecedor', de: '4', para: '9' }, { campo: 'ult_fatur', de: '600', para: '777' }, { campo: 'nota_entrada', de: '', para: '777' }, ...extra]) }];

test('desfazer: volta custo médio, último custo e última compra e apaga o histórico', async () => {
	mockB.historico = [{ ID: 8, PRODUTO_ID: 50 }]; mockB.log = campos();
	Object.assign(mockB.produto, { CUSTO_MEDIO: '1.9000000', ULT_CUSTO: '1.8000000', ULT_FATUR: 777 });
	expect(await ne.motivoParaNaoDesfazer(777)).toBe('');
	await ne.desfazer(777, { transaction: {} });
	expect(medios()).toEqual([{ produto: 50, custoMedio: 2 }]);
	expect(custo.gravarCusto.mock.calls[0][0]).toEqual({ produto: 50, ultCusto: 1.5 });
	expect(sqls(/cad_prod SET ULT_COMPRA/)[0][1]).toMatchObject({ data: '2026-01-05', fornecedor: 4, fatur: 600 });
	expect(custo.excluirHistorico).toHaveBeenCalledWith(8, { transaction: {} });
});

test('desfazer recusado: custo mudou depois, ou nota do desktop sem o valor de antes', async () => {
	mockB.historico = [{ ID: 8, PRODUTO_ID: 50 }]; mockB.log = campos();
	mockB.produto.CUSTO_MEDIO = '3.1';
	expect(await ne.motivoParaNaoDesfazer(777)).toMatch(/mudou depois da nota: 50/);
	await expect(ne.desfazer(777, { transaction: {} })).rejects.toThrow(ne.ErroCustoNaoDesfeito);
	expect(custo.gravarCusto).not.toHaveBeenCalled();
	mockB.log = [];
	expect(await ne.motivoParaNaoDesfazer(777)).toBe('atualização do custo dos produtos');
});

test('nota sem histórico de custo: nada a desfazer', async () => {
	expect(await ne.motivoParaNaoDesfazer(777)).toBe('');
	expect(await ne.desfazer(777, { transaction: {} })).toEqual([]);
});

test('preço: grava os recalculados, mantém o que ficaria zerado com aviso e leva os dois valores à auditoria', async () => {
	const linha = (tabela, de, para) => ({ tabela, descricao: `T${tabela}`, antes: { preco: de }, depois: { preco: para } });
	mockB.novas = [linha(1, 20, 19), linha(6, 111.84, 0), linha(2, 0, 0)];
	const r = await aplicar();
	expect(tabelas.gravar.mock.calls[0][1].map((n) => n.tabela)).toEqual([1, 2]);
	expect(r.avisos[0]).toMatch(/mantido em T6: a margem cadastrada é de 100%/);
	expect(ne.auditorias(777, 5, r.produtos)[0]).toMatchObject({ antes: { preco_1: 20, nota_entrada: '' }, depois: { preco_1: 19, nota_entrada: '777' }, rotulos: { preco_1: 'Preço - T1' } });
});

test('desfazer: preço que a nota mudou volta ao de antes; o alterado depois segue a regra', async () => {
	mockB.historico = [{ ID: 8, PRODUTO_ID: 50 }];
	Object.assign(mockB.produto, { CUSTO_MEDIO: '1.9', ULT_FATUR: 777 });
	mockB.log = campos([{ campo: 'preco_1', de: '25', para: '20' }]);
	await ne.desfazer(777, { transaction: {} });
	expect(tabelas.recalcular.mock.calls[0][2].linhasManuais[1]).toMatchObject({ preco: 25 });
	tabelas.recalcular.mockClear();
	mockB.log = campos([{ campo: 'preco_1', de: '25', para: '21' }]);
	await ne.desfazer(777, { transaction: {} });
	expect(tabelas.recalcular.mock.calls[0][2].linhasManuais).toEqual({});
});
