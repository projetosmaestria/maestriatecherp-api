/*
 * Conta corrente do vendedor ao faturar, cancelar e excluir (services/vendas/conta_corrente_vendedor/faturamento*.js), sem
 * banco: as contas do desktop, as condições que ligam o lançamento, o crédito aprovado no pedido, a devolução, o frete
 * do conhecimento e o estorno. A comparação com lançamentos do SAX desktop está em docs/conta_corrente_vendedor.
 * Rodar: npx jest test/vendas/conta_corrente_vendedor_faturamento
 */
const mock = { empresa: {}, nota: {}, transacao: {}, vendedor: 'S', itens: [], origem: [], creditos: [], ccv: [], tabelas: [], desconto: [], conhecimento: [], lancados: [], itensLancados: [], gravados: [], executados: [], id: 100 };
jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'pri', PUB: () => 'pub', agora: () => ({ data: '2026-12-24', hora: '10:00:00' }),
	consultar: jest.fn(async (sql) => {
		if (/pri\.empresas/.test(sql)) return [mock.empresa];
		if (/series s WHERE/.test(sql)) return mock.nota ? [mock.nota] : [];
		if (/pub\.cad_vend/.test(sql)) return mock.vendedor ? [{ ativa: mock.vendedor }] : [];
		if (/transacao_ccv/.test(sql)) return mock.ccv;
		if (/tabela_conta_corrente_vendedor/.test(sql)) return mock.tabelas;
		if (/descont_conta_corrente_vendedor/.test(sql)) return mock.desconto;
		if (/pri\.transacoes/.test(sql)) return [mock.transacao];
		if (/pri\.mvto_produtos/.test(sql)) return mock.itens;
		if (/cad_orca_credito_conta_corrente/.test(sql)) return mock.creditos;
		if (/fatur_refer/.test(sql)) return mock.conhecimento;
		if (/JOIN pri\.lancamento_conta_corrente l/.test(sql)) return mock.origem;
		if (/FROM pri\.lancamento_conta_corrente WHERE FATURAMENTO_ID/.test(sql)) return mock.lancados;
		if (/FROM pri\.item_lancamento_conta_corrente WHERE/.test(sql)) return mock.itensLancados;
		throw new Error(`SQL inesperado: ${sql}`);
	}),
	inserir: jest.fn(async (sql, p) => { mock.gravados.push({ destino: /INTO pri\.(\w+)/.exec(sql)[1], ...p }); mock.id += 1; return mock.id; }),
	executar: jest.fn(async (sql, p) => { mock.executados.push({ sql, p }); }),
}));
const calculo = require('../../services/vendas/conta_corrente_vendedor/faturamento_calculo');
const { lancar, estornar, OBS_ESTORNO } = require('../../services/vendas/conta_corrente_vendedor/faturamento');
const { ASSUNTOS } = require('../../utils/parametros_catalogo');
const { validar } = require('../../controllers/parametro/parametros_sistema')._teste;

const item = (x = {}) => ({ produto: 1, preco_tabela: 100, unitario: 110, quantidade: 2, tabela_preco: 3, desconto: 0, fator_val: 1, fator_qtde: 1, ...x });
const lancamentos = () => mock.gravados.filter((g) => g.destino === 'lancamento_conta_corrente');
const saldo = () => mock.executados.filter((e) => /SALDO_CONTA_CORRENTE/.test(e.sql)).map((e) => e.p.delta);

beforeEach(() => Object.assign(mock, {
	empresa: { CCV_VALOR_SUPERIOR_TABELA: 'S', UTILIZAR_TODAS_TRANSACOES_CCV: 'S' },
	nota: { codigo: 50, filial: 1, transacao: 4, serie: 2, numero: 15, vendedor: 7, emissao: '2026-12-24', cadastro: '2026-12-24 09:00:00', total: 220, produtos: 220, frete: 0, forma: 9, devolvida: 0, usuario: 3, serie_nome: 'NF' },
	transacao: { ent_sai: 'S', tipo: 'V', gera_financeiro: 'S', brinde: 'N' }, vendedor: 'S', itens: [item()],
	origem: [], creditos: [], ccv: [], tabelas: [], desconto: [], conhecimento: [], lancados: [], itensLancados: [], gravados: [], executados: [], id: 100,
}));

describe('contas', () => {
	test('acima e abaixo da tabela na mesma nota, com o desconto (%) só sobre o ganho', () => {
		const r = calculo.venda({ itens: [item(), item({ unitario: 95, quantidade: 1 })], percentualDesconto: 10 });
		expect(r).toMatchObject({ movimento: 'CREDITO', valor: 13 }); // 20 - 2 - 5
		expect(calculo.venda({ itens: [item({ unitario: 90 })] })).toMatchObject({ movimento: 'DEBITO', valor: 20 });
	});
	test('desconto do item, valor bruto do item e valor bruto da venda', () => {
		const itens = [item({ desconto: 10 })];
		expect(calculo.venda({ itens }).valor).toBe(10);
		expect(calculo.venda({ itens, brutoItem: true }).valor).toBe(20);
		expect(calculo.venda({ itens, brutoVenda: true }).valor).toBe(220);
		expect(calculo.venda({ itens, brutoVenda: true, brutoItem: true }).valor).toBe(20);
	});
	test('unidade de venda: preço e quantidade na unidade base', () => {
		expect(calculo.calcularItem(item({ preco_tabela: 10, unitario: 11, quantidade: 24, fator_val: 12, fator_qtde: 12 }))).toMatchObject({ quantidade: 2, tabela: 120, vendido: 132, diferenca: 12 });
	});
	test('brinde é sempre débito do valor dos itens, mesmo com o valor bruto da venda', () => {
		expect(calculo.venda({ itens: [item({ preco_tabela: 0 })], brinde: true })).toMatchObject({ movimento: 'DEBITO', valor: 220, semTabela: [] });
		expect(calculo.venda({ itens: [item()], brinde: true, brutoVenda: true })).toMatchObject({ movimento: 'DEBITO', valor: 220 });
	});
	test('item sem preço de tabela fica de fora', () => {
		const r = calculo.venda({ itens: [item(), item({ produto: 2, preco_tabela: 0, unitario: 500 })] });
		expect(r.valor).toBe(20);
		expect(r.semTabela).toHaveLength(1);
	});
	test('devolução parcial, produto repetido na origem consome cada linha uma vez', () => {
		const origem = [{ produto: 1, quantidade: 2, tabela: 100, vendido: 110, desconto: 2 }, { produto: 1, quantidade: 3, tabela: 100, vendido: 90, desconto: 0 }];
		expect(calculo.devolucao({ itens: [{ produto: 1, quantidade: 1 }], origem })).toMatchObject({ movimento: 'DEBITO', valor: 9 });
		const r = calculo.devolucao({ itens: [{ produto: 1, quantidade: 5 }], origem });
		expect(r.itens.map((i) => i.quantidade)).toEqual([2, 3]);
		expect(r).toMatchObject({ movimento: 'CREDITO', valor: 12 }); // 18 - 30
	});
	test('frete do conhecimento: até o mínimo, inteiro; acima, o que passa do limite', () => {
		expect(calculo.freteConhecimento({ produtos: 500, frete: 80, minimoIsencao: 500, percentualLimite: 5 })).toBe(80);
		expect(calculo.freteConhecimento({ produtos: 1000, frete: 80, minimoIsencao: 500, percentualLimite: 5 })).toBe(30);
	});
	test('crédito aprovado no pedido: três faturamentos somam exatamente o crédito', () => {
		const parte = (nota, total) => calculo.creditoDoPedido([{ produto: 1, valor: 10, quantidade: 3, faturada_nota: nota, faturada_total: total }]).valor;
		expect([parte(1, 1), parte(1, 2), parte(1, 3)]).toEqual([3.33, 3.34, 3.33]);
		expect(parte(3, 3)).toBe(10);
		expect(parte(0, 0)).toBe(0);
	});
});

describe('lancar', () => {
	test('venda: grava o lançamento com os itens e soma no saldo do vendedor', async () => {
		const r = await lancar({}, { nota: 50 });
		expect(r.lancamentos).toHaveLength(1);
		expect(lancamentos()[0]).toMatchObject({ empresa: 1, nota: 50, tipo: 'FATURAMENTO', movimento: 'CREDITO', valor: 20, vendedor: 7, aceite: 'S', descricao: 'NF - 000000015' });
		expect(mock.gravados.find((g) => g.destino === 'item_lancamento_conta_corrente')).toMatchObject({ produto: 1, quantidade: 2, tabela: 100, vendido: 110, tabela_preco: 3 });
		expect(saldo()).toEqual([20]);
	});
	test.each([
		['parâmetros desligados', () => { mock.empresa.CCV_VALOR_SUPERIOR_TABELA = 'N'; }],
		['base sem as colunas', () => { mock.empresa = {}; }],
		['vendedor sem o cálculo ativo', () => { mock.vendedor = 'N'; }],
		['nota sem vendedor', () => { mock.vendedor = null; }],
		['transação fora da lista', () => { mock.empresa.UTILIZAR_TODAS_TRANSACOES_CCV = 'N'; }],
		['brinde sem o parâmetro', () => { mock.transacao.brinde = 'S'; }],
		['vendido pelo preço de tabela', () => { mock.itens = [item({ unitario: 100 })]; }],
		['entrada que não é devolução nem conhecimento', () => { mock.transacao = { ent_sai: 'E', tipo: 'C' }; }],
		['devolução sem o parâmetro', () => { mock.transacao = { ent_sai: 'E', tipo: 'D' }; mock.nota.devolvida = 40; }],
	])('não lança: %s', async (_, preparar) => {
		preparar();
		expect((await lancar({}, { nota: 50 })).lancamentos).toEqual([]);
		expect(mock.gravados).toEqual([]);
		expect(saldo()).toEqual([]);
	});
	test('transação e série na lista da empresa', async () => {
		mock.empresa.UTILIZAR_TODAS_TRANSACOES_CCV = 'N';
		mock.ccv = [{ ID: 1 }];
		expect((await lancar({}, { nota: 50 })).lancamentos).toHaveLength(1);
	});
	test('só as tabelas de preço escolhidas; lista vazia vale todas', async () => {
		mock.empresa.CCV_UTILIZAR_TABELAS_PRECO = 'S';
		mock.itens = [item(), item({ produto: 2, tabela_preco: 8, unitario: 200 })];
		mock.tabelas = [{ id: 3 }];
		expect((await lancar({}, { nota: 50 })).lancamentos[0].valor).toBe(20);
		mock.tabelas = [];
		expect((await lancar({}, { nota: 50 })).lancamentos[0].valor).toBe(220);
	});
	test('frete e desconto da forma de pagamento; item sem tabela vira aviso', async () => {
		mock.empresa.CCV_FRETE = 'S';
		mock.nota.frete = 30;
		mock.desconto = [{ p: 2 }];
		mock.itens.push(item({ produto: 2, preco_tabela: 0 }));
		const r = await lancar({}, { nota: 50 });
		expect(r.lancamentos.map((l) => [l.tipo, l.movimento, l.valor])).toEqual([['FATURAMENTO', 'CREDITO', 20], ['FRETE', 'CREDITO', 30], ['DESCONTO', 'CREDITO', 4.4]]);
		expect(r.avisos[0]).toMatch(/1 item\(ns\) sem preço de tabela/);
	});
	test('crédito aprovado no pedido: lançamento direto sem aceite, em nome de quem aprovou, fora do saldo', async () => {
		mock.itens = [item({ unitario: 90 })];
		mock.creditos = [{ pedido: 5, usuario: 12, observacao: 'Combinado', valor: 20, produto: 1, tabela_preco: 3, quantidade: 4, faturada_total: 2, faturada_nota: 2 }];
		await lancar({}, { nota: 50 });
		expect(lancamentos().map((l) => [l.tipo, l.movimento, l.valor, l.aceite, l.usuario])).toEqual([['FATURAMENTO', 'DEBITO', 20, 'S', 3], ['LANCAMENTO_DIRETO', 'CREDITO', 10, 'N', 12]]);
		expect(saldo()).toEqual([-20]);
	});
	test('devolução de venda: débito do ganho e do frete', async () => {
		Object.assign(mock.empresa, { CCV_DEVOLUCAO_MERCADORIA: 'S', CCV_FRETE: 'S' });
		Object.assign(mock, { transacao: { ent_sai: 'E', tipo: 'D' }, origem: [{ produto: 1, tabela_preco: 3, quantidade: 2, tabela: 100, vendido: 110, desconto: 0 }] });
		Object.assign(mock.nota, { devolvida: 40, frete: 5 });
		mock.itens = [item({ quantidade: 1 })];
		await lancar({}, { nota: 50 });
		expect(lancamentos().map((l) => [l.tipo, l.movimento, l.valor])).toEqual([['FATURAMENTO', 'DEBITO', 10], ['FRETE', 'DEBITO', 5]]);
	});
	test('conhecimento de transporte: débito para o vendedor das notas, com a conta na observação', async () => {
		Object.assign(mock.empresa, { CCV_FRETE: 'S', CCV_PERCENTUAL_LIMITE_FRETE: 5 });
		Object.assign(mock, { transacao: { ent_sai: 'E', tipo: 'H' }, conhecimento: [{ vendedor: 21, valor: 1000, frete: 0 }] });
		mock.nota.total = 80;
		await lancar({}, { nota: 50 });
		expect(lancamentos()).toHaveLength(1);
		expect(lancamentos()[0]).toMatchObject({ tipo: 'FRETE', movimento: 'DEBITO', valor: 30, vendedor: 21 });
		expect(lancamentos()[0].observacao).toMatch(/Resultado: R\$30,00/);
	});
});

describe('estornar', () => {
	const l = (x) => ({ id: 1, empresa: 1, tipo: 'FATURAMENTO', vendedor: 7, movimento: 'CREDITO', valor: 20, descricao: 'NF', observacao: '', aceite: 'S', ...x });
	test('um contrário para cada lançamento, com os itens, e o saldo volta', async () => {
		mock.lancados = [l(), l({ id: 2, tipo: 'DESCONTO', valor: 4 })];
		mock.itensLancados = [{ produto: 1, quantidade: 2, tabela: 100, vendido: 110 }];
		const r = await estornar({}, { nota: 50, usuario: 3 });
		expect(r.lancamentos.map((x) => [x.tipo, x.movimento, x.valor])).toEqual([['FATURAMENTO', 'DEBITO', 20], ['DESCONTO', 'DEBITO', 4]]);
		expect(lancamentos()[0]).toMatchObject({ observacao: OBS_ESTORNO, data: '2026-12-24', usuario: 3 });
		expect(saldo()).toEqual([-20, -4]);
	});
	test('crédito do pedido sem aceite só sai; com aceite é estornado', async () => {
		mock.lancados = [l({ tipo: 'LANCAMENTO_DIRETO', aceite: 'N' })];
		const r = await estornar({}, { nota: 50 });
		expect(r).toMatchObject({ lancamentos: [], excluidos: [{ id: 1 }] });
		expect(saldo()).toEqual([]);
		mock.lancados = [l({ tipo: 'LANCAMENTO_DIRETO' })];
		expect((await estornar({}, { nota: 50 })).lancamentos).toHaveLength(1);
	});
	test('sem lançamento ou já estornada: nada', async () => {
		expect(await estornar({}, { nota: 50 })).toEqual({ lancamentos: [], excluidos: [] });
		mock.lancados = [l(), l({ id: 2, movimento: 'DEBITO', observacao: OBS_ESTORNO })];
		expect(await estornar({}, { nota: 50 })).toEqual({ lancamentos: [], excluidos: [] });
		expect(mock.gravados).toEqual([]);
	});
});

test('parâmetros por empresa, com os limites', () => {
	const cat = ASSUNTOS.conta_corrente_vendedor.empresa;
	expect(Object.keys(cat)).toHaveLength(16);
	expect(ASSUNTOS.conta_corrente_vendedor.sistema).toBeUndefined();
	expect(validar(cat, { CCV_FRETE: 's', CCV_PERCENTUAL_LIMITE_FRETE: 5.555, CCV_VALOR_MINIMO_ISENCAO_FRETE: 500 }).valores).toEqual({ CCV_FRETE: 'S', CCV_PERCENTUAL_LIMITE_FRETE: 5.56, CCV_VALOR_MINIMO_ISENCAO_FRETE: 500 });
	expect(validar(cat, { CCV_PERCENTUAL_DESCONTO: 101, CCV_BRINDES: 'X' }).problemas).toHaveLength(2);
});
