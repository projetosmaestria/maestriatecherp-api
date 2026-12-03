/*
 * Motor de comissões sobre o pedido (services/vendas/comissao_motor/pedido_calculo.js): linhas de comis_gerorca por
 * parcela (P4), totais de vend_orca, vendedor 0 (decisão 9a), parte faturada de cada item na nota (P2/P3) e a passagem
 * da comissão do pedido para a nota, por faturamento e por parcela (docs/comissoes/levantamento_pedido.md). Sem banco.
 * Rodar: npx jest test/vendas/comissao_motor_pedido.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => ({ PRI: () => 'principal', PUB: () => 'publico', FIN: () => 'financeiro' }));

const pc = require('../../services/vendas/comissao_motor/pedido_calculo');
const { calcularPedido } = require('../../services/vendas/comissao_calculo/pedido');

const PARAM = { TIPO_PGTO_COMIS: 'F', LIBER_COMIS: 'AF', LIBERAR_COMIS_REPASSE: 'N', BASE_COMIS: 'V', COMISSAO_VALOR_BRUTO_ITEM: 'N' };

// Regra geral de 5% (valores padrão de regras_comis)
const regra = (extra = {}) => ({
	CODIGO: 1, COMISSAO: 5, TIPO_PERC: 'F', USAR_LBV: 'N', LBV_BASE: 0, APLIC_REG: 'G', SUBAPLIC_REG: 'C', DOMINIO: '*', PESSOA: '*', ATIV_EMPR: '*',
	CONSUM_FINAL: '*', APLIC_CENTR: 'G', APLIC_TRANS: 'G', APLIC_SERIES: 'G', APLIC_PGTO: 'G', APLIC_VEND: 'G', APLIC_TAB: 'G', APLIC_PROD: 'G',
	SUBAPLIC_PROD: 'P', GRUPO: 0, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 0, FORNECEDOR: 0, TIPO_PROD: 'SSSSSSSSSS', APLIC_SERV: 'G', SUBAPLIC_SERV: 'S',
	RENTAB: 'N', RENTAB_TIPO: 'P', RENTAB_SINAL: '=', RENTAB_VAL: 0, DESC_TIPO: 'P', DESC_VAL_INICIAL: 0, DESC_VAL_FINAL: 0, ICMS: 'N', ICMS_TIPO: 'P',
	ICMS_SINAL: '=', ICMS_VAL: 0, PRAZO: 'N', PRAZO_SINAL: '=', PRAZO_VAL: 0, VENDA_COMPART: 'G', BASE_COMPART: 'D', INDICACAO: 'N', INCIDENCIA: 100,
	LIMIT_COMIS: 'N', DESCONTO: 'N', TIPOVALORCALCULODESCONTO: 'T', APLICAVEL_TIPO_RECEBIMENTO: 'G', GERAR_CREDITO: 'N', DESCONTAR_ICMS_BASE_CALCULO: 'N',
	APLICACAO_EMPRESAS: 'G', COMISSAO_POR_FAIXA_DE_VALOR: 'N', itens: [], faixas: [], ...extra,
});

// Pedido fictício: o mesmo produto em dois itens (10 + 10 unidades a 10,00) e um serviço; um vendedor
function dadosPedido(extra = {}) {
	return {
		parametros: { ...PARAM, BASE_COMIS: 'V' },
		orcamento: { CODIGO: 500, CLIENTE: 9, FILIAL: 1, DEPART: 0, FORMA_PAGAMENTO: 1, PRAZO_MEDIO: 0, TOTAL_PRODUTOS: 200, TOTAL_SERVICOS: 50, DESC_PROD: 0, DESC_SERV: 0 },
		empresa_estado: 'PR', cliente: { existe: true, estado: 'PR', regiao: 0, subregiao: 0 },
		produtos: [
			{ SEQUENCIA: 1, PRODUTO: 70, APROVADO: 'S', UNITARIO: 10, QUANTIDADE: 10, DESCONTO: 0, TABELA: 0, PRECO_TABELA: 10, CUSTO_MEDIO: 5, cadastro: {} },
			{ SEQUENCIA: 2, PRODUTO: 70, APROVADO: 'S', UNITARIO: 10, QUANTIDADE: 10, DESCONTO: 0, TABELA: 0, PRECO_TABELA: 10, CUSTO_MEDIO: 5, cadastro: {} },
		],
		servicos: [{ SEQUENCIA: 1, SERVICO: 30, APROVADO: 'S', UNITARIO: 50, QUANTIDADE: 1, DESCONTO: 0, PRECO_TABELA: 50, CUSTO_MEDIO: 0, cadastro: {} }],
		vendedores: [{ CODIGO: 1, VENDEDOR: 4, SEQ: 1, COMISSIONADO: 'S', COMISSIONADO_ATUAL: 'S', TIPO: 'V' }],
		parcelas: [{ CODIGO: 801, PARCELA: 1, VALOR: 125, TIPO_RECEB: 0 }, { CODIGO: 802, PARCELA: 2, VALOR: 125, TIPO_RECEB: 0 }],
		regras: [regra()],
		...extra,
	};
}

// Nota fictícia carregada como pelo motor do faturamento
function nota(extra = {}) {
	return {
		cabecalho: { codigo: 900, filial: 1, data_saida: '2026-11-10', data_emissao: '2026-11-10', serie_nome: '1', numero: 55 },
		transacao: { tipo: 'V', referenciar: 'N', comissao: 'S' },
		vendedores: [{ codigo: 31, vendedor: 4, seq: 1, comissionado: 'S' }],
		parcelas: [
			{ codigo: 701, parcela: 1, valor: 60, valor_pago: 60, parcial: 'N', data_pgto: '2026-11-20', vencimento: '2026-12-10' },
			{ codigo: 702, parcela: 2, valor: 40, valor_pago: 0, parcial: 'N', data_pgto: null, vencimento: '2027-01-10' },
		],
		em_aberto: 1, cheque_pendente: false,
		...extra,
	};
}

describe('comissão dos itens do pedido (comis_gerorca)', () => {
	test('por faturamento: uma linha por item, sem parcela', () => {
		const d = dadosPedido();
		const linhas = pc.linhasGerorca(calcularPedido(d, {}), d.parcelas);
		expect(linhas).toHaveLength(3);
		expect(linhas.map((l) => [l.tipo, l.item, l.chave, l.base, l.comissao, l.sequencia_parcela])).toEqual([
			['P', 1, 70, 100, 5, 0], ['P', 2, 70, 100, 5, 0], ['S', 1, 30, 50, 2.5, 0],
		]);
	});

	test('por parcela: uma linha por parcela com o número dela (P4)', () => {
		const d = dadosPedido({ parametros: { ...PARAM, TIPO_PGTO_COMIS: 'P' } });
		const linhas = pc.linhasGerorca(calcularPedido(d, {}), d.parcelas);
		expect(linhas).toHaveLength(6);
		const item1 = linhas.filter((l) => l.tipo === 'P' && l.item === 1);
		expect(item1.map((l) => [l.sequencia_parcela, l.parcela_id, l.base, l.comissao])).toEqual([[1, 801, 50, 2.5], [2, 802, 50, 2.5]]);
		// a chave única (pedido, vendedor, item, tipo, parcela) não se repete
		const chaves = new Set(linhas.map((l) => `${l.vendedor}|${l.item}|${l.tipo}|${l.sequencia_parcela}`));
		expect(chaves.size).toBe(linhas.length);
	});

	test('totais de vend_orca: base só dos itens com comissão', () => {
		const tot = pc.totaisPorVendedor([
			{ vendedor: 4, tipo: 'P', base: 100, comissao: 5 }, { vendedor: 4, tipo: 'P', base: 80, comissao: 0 }, { vendedor: 4, tipo: 'S', base: 50, comissao: 2.5 },
		]);
		expect(tot).toEqual([{ vendedor: 4, base_prod: 100, base_serv: 50, comis_prod: 5, comis_serv: 2.5, linhas: 3 }]);
	});
});

describe('vendedor 0 no pedido (decisão 9a)', () => {
	test('um só vendedor gravado como 0 passa a ser o do cabeçalho', () => {
		expect(pc.vendedorZero([{ CODIGO: 12, VENDEDOR: 0 }], 4)).toEqual({ codigo: 12, de: 0, para: 4 });
	});
	test('com dois vendedores, vendedor válido ou cabeçalho sem vendedor, nada muda', () => {
		expect(pc.vendedorZero([{ CODIGO: 12, VENDEDOR: 0 }, { CODIGO: 13, VENDEDOR: 5 }], 4)).toBeNull();
		expect(pc.vendedorZero([{ CODIGO: 12, VENDEDOR: 7 }], 4)).toBeNull();
		expect(pc.vendedorZero([{ CODIGO: 12, VENDEDOR: 0 }], 0)).toBeNull();
	});
});

describe('parte faturada de cada item na nota (P2 e P3)', () => {
	const pedidos = [{ pedido: 500, itens: [
		{ tipo: 'P', item: 1, chave: 70, quantidade: 10 }, { tipo: 'P', item: 2, chave: 70, quantidade: 10 }, { tipo: 'S', item: 1, chave: 30, quantidade: 1 },
		{ tipo: 'P', item: 3, chave: 71, quantidade: 4 },
	] }];

	test('faturamento parcial: cada nota recebe só a parte faturada', () => {
		const partes = pc.partesDaNota(pedidos, [{ tipo: 'P', chave: 70, quantidade: 5 }, { tipo: 'S', chave: 30, quantidade: 1 }]);
		expect(partes.get('500|P|1')).toBe(0.25);
		expect(partes.get('500|P|2')).toBe(0.25);
		expect(partes.get('500|S|1')).toBe(1);
		expect(partes.get('500|P|3')).toBe(0); // não faturado nesta nota
	});

	test('mesmo produto em dois itens, tudo faturado: cada item uma vez (sem duplicar)', () => {
		const partes = pc.partesDaNota(pedidos, [{ tipo: 'P', chave: 70, quantidade: 12 }, { tipo: 'P', chave: 70, quantidade: 8 }]);
		expect(partes.get('500|P|1')).toBe(1);
		expect(partes.get('500|P|2')).toBe(1);
	});

	test('quantidade faturada acima da pedida fica limitada a 1', () => {
		expect(pc.partesDaNota(pedidos, [{ tipo: 'P', chave: 71, quantidade: 9 }]).get('500|P|3')).toBe(1);
	});

	test('dois pedidos na mesma nota com o mesmo produto: a nota é repartida pelo pedido', () => {
		const dois = [{ pedido: 1, itens: [{ tipo: 'P', item: 1, chave: 70, quantidade: 6 }] }, { pedido: 2, itens: [{ tipo: 'P', item: 1, chave: 70, quantidade: 4 }] }];
		const partes = pc.partesDaNota(dois, [{ tipo: 'P', chave: 70, quantidade: 5 }]);
		expect(partes.get('1|P|1')).toBe(0.5);
		expect(partes.get('2|P|1')).toBe(0.5);
	});
});

describe('passagem da comissão do pedido para a nota', () => {
	const gerorca = [
		{ pedido: 500, vendedor: 4, tipo: 'P', item: 1, chave: 70, base: 50, comissao: 2.5 }, { pedido: 500, vendedor: 4, tipo: 'P', item: 1, chave: 70, base: 50, comissao: 2.5 },
		{ pedido: 500, vendedor: 4, tipo: 'P', item: 2, chave: 70, base: 100, comissao: 5 },
		{ pedido: 500, vendedor: 4, tipo: 'S', item: 1, chave: 30, base: 50, comissao: 2.5 },
		{ pedido: 500, vendedor: 8, tipo: 'P', item: 1, chave: 70, base: 100, comissao: 3 }, // vendedor que não está na nota
	];
	const partes = new Map([['500|P|1', 0.5], ['500|P|2', 0.5], ['500|S|1', 1]]);

	test('por faturamento: soma as parcelas do pedido, aplica a parte faturada e grava uma comissão liberada (AF)', () => {
		const r = pc.calcularNotaDoPedido(nota(), gerorca, partes, { parametros: PARAM });
		expect(r.itens.map((l) => [l.cod_ped, l.tipo, l.item, l.chave, l.base, l.comissao])).toEqual([
			[500, 'P', 1, 70, 50, 2.5], [500, 'P', 2, 70, 50, 2.5], [500, 'S', 1, 30, 50, 2.5],
		]);
		expect(r.itens.some((l) => l.vendedor === 8)).toBe(false);
		expect(r.vendNf).toEqual([{ codigo: 31, vendedor: 4, base_prod: 100, base_serv: 50, comis_prod: 5, comis_serv: 2.5, comissionado: 'S' }]);
		expect(r.pagamentos).toEqual([{ vendedor: 4, cod_rec: 0, vencimento: '2026-11-10', base: 150, comissao: 7.5, liberado: 'S', data_lib: '2026-11-10' }]);
	});

	test('por faturamento com AP: só libera com todas as parcelas pagas', () => {
		const r = pc.calcularNotaDoPedido(nota(), gerorca, partes, { parametros: { ...PARAM, LIBER_COMIS: 'AP' } });
		expect(r.pagamentos[0]).toMatchObject({ liberado: 'N', data_lib: null });
	});

	test('por parcela: uma comissão por parcela da nota, proporcional ao valor, a última com o resto; AP libera a paga', () => {
		const r = pc.calcularNotaDoPedido(nota(), gerorca, partes, { parametros: { ...PARAM, TIPO_PGTO_COMIS: 'P', LIBER_COMIS: 'AP' } });
		expect(r.pagamentos).toEqual([
			{ vendedor: 4, cod_rec: 701, vencimento: '2026-12-10', base: 90, comissao: 4.5, liberado: 'S', data_lib: '2026-11-20' },
			{ vendedor: 4, cod_rec: 702, vencimento: '2027-01-10', base: 60, comissao: 3, liberado: 'N', data_lib: null },
		]);
	});

	test('por parcela sem parcela na nota: uma comissão da nota, liberada', () => {
		const r = pc.calcularNotaDoPedido(nota({ parcelas: [] }), gerorca, partes, { parametros: { ...PARAM, TIPO_PGTO_COMIS: 'P' } });
		expect(r.pagamentos).toEqual([{ vendedor: 4, cod_rec: 0, vencimento: '2026-11-10', base: 150, comissao: 7.5, liberado: 'S', data_lib: '2026-11-10' }]);
	});

	test('filtro por vendedor: só as comissões dele', () => {
		const n2 = nota({ vendedores: [{ codigo: 31, vendedor: 4, comissionado: 'S' }, { codigo: 32, vendedor: 8, comissionado: 'S' }] });
		const r = pc.calcularNotaDoPedido(n2, gerorca, partes, { parametros: PARAM, vendedor: 8 });
		expect(r.vendedores).toEqual([8]);
		expect(r.pagamentos).toEqual([expect.objectContaining({ vendedor: 8, base: 50, comissao: 1.5 })]);
	});

	test('nota sem nenhum item do pedido: vend_nf zerado e nenhuma comissão a pagar', () => {
		const r = pc.calcularNotaDoPedido(nota(), gerorca, new Map(), { parametros: PARAM });
		expect(r.itens).toEqual([]);
		expect(r.pagamentos).toEqual([]);
		expect(r.vendNf[0]).toMatchObject({ base_prod: 0, comis_prod: 0 });
	});
});
