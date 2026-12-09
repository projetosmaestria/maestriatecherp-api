/*
 * Motor de comissões sobre o faturamento (services/vendas/comissao_motor): seleção da regra, percentual, base, cálculo da
 * nota (por faturamento e por parcela, liberação, venda compartilhada, devolução, crédito ao cliente) e as correções dos
 * defeitos do desktop (docs/comissoes/levantamento_motor.md). Funções puras: sem banco.
 * Rodar: npx jest test/vendas/comissao_motor.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => ({ PRI: () => 'principal', PUB: () => 'publico', FIN: () => 'financeiro' }));
jest.mock('../../services/financeiro/baixa/credito', () => ({}));
jest.mock('../../utils/auditoria', () => ({}));
jest.mock('../../services/vendas/comissao_motor/dados', () => ({ CAMPO_PERIODO: {} }));

const regras = require('../../services/vendas/comissao_motor/regras');
const calculo = require('../../services/vendas/comissao_motor/calculo');
const { situacao } = require('../../services/vendas/comissao_motor/index');

// Regra com os valores padrão de regras_comis (todas as dimensões "Geral", sem condições)
const regra = (codigo, extra = {}) => ({
	CODIGO: codigo, COMISSAO: 5, TIPO_PERC: 'F', USAR_LBV: 'N', LBV_BASE: 0, APLIC_REG: 'G', SUBAPLIC_REG: 'C', DOMINIO: '*', PESSOA: '*', ATIV_EMPR: '*',
	CONSUM_FINAL: '*', APLIC_CENTR: 'G', APLIC_TRANS: 'G', APLIC_SERIES: 'G', APLIC_PGTO: 'G', APLIC_VEND: 'G', APLIC_TAB: 'G', APLIC_PROD: 'G',
	SUBAPLIC_PROD: 'P', GRUPO: 0, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 0, FORNECEDOR: 0, TIPO_PROD: 'SSSSSSSSSS', APLIC_SERV: 'G', SUBAPLIC_SERV: 'S',
	RENTAB: 'N', RENTAB_TIPO: 'P', RENTAB_SINAL: '=', RENTAB_VAL: 0, DESC_TIPO: 'P', DESC_VAL_INICIAL: 0, DESC_VAL_FINAL: 0, ICMS: 'N', ICMS_TIPO: 'P',
	ICMS_SINAL: '=', ICMS_VAL: 0, PRAZO: 'N', PRAZO_SINAL: '=', PRAZO_VAL: 0, VENDA_COMPART: 'G', BASE_COMPART: 'D', INDICACAO: 'N', INCIDENCIA: 100,
	LIMIT_COMIS: 'N', DESCONTO: 'N', TIPOVALORCALCULODESCONTO: 'T', APLICAVEL_TIPO_RECEBIMENTO: 'G', GERAR_CREDITO: 'N', DESCONTAR_ICMS_BASE_CALCULO: 'N',
	APLICACAO_EMPRESAS: 'G', COMISSAO_POR_FAIXA_DE_VALOR: 'N', ...extra,
});

const ctxItem = (extra = {}) => ({
	prodServ: 'P', codigo: 10, grupo: 1, subgrupo: 2, marca: 3, classFiscal: 4, tipoProd: 0, fornecedores: new Set(), cliente: 77, regiao: 0, subregiao: 0,
	dominio: 'E', pessoa: 'J', consumidorFinal: 'N', atividade: 'R', centro: 0, filial: 1, transacao: 5, serie: 1, formaPgto: 1, tipoRecebimento: 2,
	porParcela: false, vendedor: 4, tabela: 0, rentV: 0, rentP: 0, descV: 0, descP: 0, descVUnit: 0, descPUnit: 0, icmsV: 0, icmsP: 0, prazo: 0,
	compart: 'G', indicacao: false, ...extra,
});

const PARAM = { TIPO_PGTO_COMIS: 'F', LIBER_COMIS: 'AF', LIBERAR_COMIS_REPASSE: 'N', BASE_COMIS: 'V', COMISSAO_VALOR_BRUTO_ITEM: 'N', COMISSAO_POR_FAIXA_DE_VALOR: 'N',
	PERIODO_COMISSAO_FAIXA_VALORES: 'DATA_LANCAMENTO' };

// Nota de venda fictícia: 2 produtos (1.000 e 500), um vendedor comissionado
function nota(extra = {}) {
	return {
		cabecalho: {
			codigo: 100, filial: 1, serie: 1, serie_nome: '1', numero: 55, cliente: 77, cli_for: 'C', depart: 0, transacao: 5, forma_pagamento: 1,
			data_emissao: '2026-11-10', data_saida: '2026-11-10', prazo_medio: 30, base_icms: 0, valor_icms: 0, total_produtos: 1500, desc_prod: 0,
			total_servicos: 0, desc_serv: 0, total_nf: 1500, juros_cli: 0, juros_pgto: 0, nf_devolvida: 0, cancelada: 'N', situacao_nfe: 'A', ...(extra.cabecalho || {}),
		},
		transacao: { tipo: 'V', referenciar: 'N', comissao: 'S', considerar_origem: 'S', ...(extra.transacao || {}) },
		origem_comissao: extra.origem_comissao ?? null,
		cliente: { estado: 'PR', pessoa: 'J', consumidor_final: 'N', atividade: 'R' },
		empresa: { estado: 'PR' },
		produtos: extra.produtos || [
			{ item: 1, produto: 10, unitario: 100, quantidade: 10, desconto: 0, status: '', tabela: 0, preco_tabela: 100, custo_medio: 60, ult_custo: 60, grupo: 1, tipo: 0 },
			{ item: 2, produto: 11, unitario: 50, quantidade: 10, desconto: 0, status: '', tabela: 0, preco_tabela: 50, custo_medio: 30, ult_custo: 30, grupo: 1, tipo: 0 },
		],
		servicos: extra.servicos || [],
		vendedores: extra.vendedores || [{ codigo: 900, vendedor: 4, seq: 1, comissionado: 'S', tipo: 'V', cliente_id: 0 }],
		parcelas: extra.parcelas || [],
		em_aberto: extra.em_aberto || 0,
		cheque_pendente: !!extra.cheque_pendente,
		origem: extra.origem || null,
		gravadas: extra.gravadas || { pagamentos: [], itens: [] },
	};
}
const calcular = (nt, cat, par = {}, opc = {}) => calculo.calcularNota(nt, { parametros: { ...PARAM, ...par }, catalogo: cat, ...opc });

describe('Seleção da regra (RegraComissaoNew)', () => {
	test('regra específica do produto vence a geral; empate desfeito pelo código (D11)', () => {
		const cat = regras.preparar(
			[regra(3, { COMISSAO: 2 }), regra(1, { COMISSAO: 3 }), regra(2, { APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', COMISSAO: 7 })],
			[{ REGRA: 2, TIPO: 'P', COD_ITEM: 10, AUX: 0 }],
		);
		expect(regras.escolher(cat, ctxItem()).CODIGO).toBe(2);
		expect(regras.escolher(cat, ctxItem({ codigo: 99 })).CODIGO).toBe(1);
	});

	test('transação específica confere a empresa (AUX); tipo de recebimento só vale por parcela', () => {
		const cat = regras.preparar(
			[regra(1, { APLIC_TRANS: 'E' }), regra(2, { APLICAVEL_TIPO_RECEBIMENTO: 'E' })],
			[{ REGRA: 1, TIPO: 'T', COD_ITEM: 5, AUX: 2 }, { REGRA: 2, TIPO: 'TR', COD_ITEM: 9, AUX: 0 }],
		);
		expect(regras.escolher(cat, ctxItem({ filial: 1 }))?.CODIGO).toBe(2); // por faturamento a TR não entra na consulta
		expect(regras.escolher(cat, ctxItem({ filial: 2 })).CODIGO).toBe(1);
		expect(regras.escolher(cat, ctxItem({ filial: 1, porParcela: true }))).toBeNull();
	});

	test('produto condicional: grupo, fornecedor e tipo do produto', () => {
		const cat = regras.preparar([regra(1, { APLIC_PROD: 'C', GRUPO: 1, FORNECEDOR: 50, TIPO_PROD: 'NS' })], []);
		expect(regras.escolher(cat, ctxItem({ tipoProd: 1, fornecedores: new Set([50]) }))?.CODIGO).toBe(1);
		expect(regras.escolher(cat, ctxItem({ tipoProd: 0, fornecedores: new Set([50]) }))).toBeNull();
		expect(regras.escolher(cat, ctxItem({ tipoProd: 1, fornecedores: new Set([51]) }))).toBeNull();
	});

	test('rentabilidade e desconto como condição da regra', () => {
		const cat = regras.preparar([
			regra(1, { RENTAB: 'S', RENTAB_TIPO: 'P', RENTAB_SINAL: '>=', RENTAB_VAL: 30 }),
			regra(2, { DESCONTO: 'S', DESC_TIPO: 'P', DESC_VAL_INICIAL: 5, DESC_VAL_FINAL: 10 }),
		], []);
		expect(regras.escolher(cat, ctxItem({ rentP: 40 })).CODIGO).toBe(1);
		expect(regras.escolher(cat, ctxItem({ rentP: 10, descP: 7 })).CODIGO).toBe(2);
		expect(regras.escolher(cat, ctxItem({ rentP: 10, descP: 2 }))).toBeNull();
	});
});

describe('Percentual e base', () => {
	test('LBV (variável), teto da regra e faixa de valores', () => {
		const cat = regras.preparar([regra(1, { TIPO_PERC: 'V', COMISSAO: 4 }), regra(2, { LIMIT_COMIS: 'S', TIPO_PERC: 'V', COMISSAO: 4 }),
			regra(3, { COMISSAO_POR_FAIXA_DE_VALOR: 'S', COMISSAO: 1 })], [],
		[{ REGRA_COMISSAO_ID: 3, VALOR_ATE: 10000, PERCENTUAL_COMISSAO: 2 }, { REGRA_COMISSAO_ID: 3, VALOR_ATE: 50000, PERCENTUAL_COMISSAO: 3 }]);
		// margem do item 50% sobre margem de tabela 25% → 8%; com teto → 4%
		const ctx = { custoMedio: 60, unitLiquido: 120, precoVenda: 80 };
		expect(regras.percentual(cat, cat.regras[0], ctx)).toBeCloseTo(8);
		expect(regras.percentual(cat, cat.regras[1], ctx)).toBeCloseTo(4);
		expect(regras.percentual(cat, cat.regras[2], { faixaAtiva: true, totalPeriodo: 20000 })).toBe(3);
		expect(regras.percentual(cat, cat.regras[2], { faixaAtiva: true, totalPeriodo: 90000 })).toBe(1);
		expect(regras.percentual(cat, cat.regras[2], { faixaAtiva: false, totalPeriodo: 20000 })).toBe(1);
	});

	test('bases do parâmetro BASE_COMIS com incidência', () => {
		const item = { valor: 1100, custoMedio: 60, quantidade: 10, ultimoCusto: 70, juros: 10 };
		expect(regras.valorBase('V', item)).toBeCloseTo(1100);
		expect(regras.valorBase('VJ', item)).toBeCloseTo(1000);
		expect(regras.valorBase('RC', item)).toBeCloseTo(500);
		expect(regras.valorBase('RUJ', item)).toBeCloseTo(300);
		expect(regras.valorBase('V', { ...item, incidencia: 50 })).toBeCloseTo(550);
	});
});

describe('Cálculo da nota', () => {
	const cat5 = () => regras.preparar([regra(1)], []);

	test('por faturamento: uma comissão por vendedor, liberada ao faturar (AF)', () => {
		const r = calcular(nota(), cat5());
		expect(r.itens).toHaveLength(2);
		expect(r.pagamentos).toEqual([{ vendedor: 4, cod_rec: 0, vencimento: '2026-11-10', base: 1500, comissao: 75, liberado: 'S', data_lib: '2026-11-10' }]);
		expect(r.vendNf[0]).toMatchObject({ base_prod: 1500, comis_prod: 75 });
	});

	test('nota com vários pedidos (etapa 3 do faturamento de saída): cada item comissiona o vendedor do pedido dele', () => {
		const n = nota({
			vendedores: [{ codigo: 900, vendedor: 4, seq: 1, comissionado: 'S', tipo: 'V' }, { codigo: 901, vendedor: 5, seq: 2, comissionado: 'S', tipo: 'V' }],
		});
		n.produtos[0].vendedores = [4];
		n.produtos[1].vendedores = [5];
		const r = calcular(n, cat5());
		// Sem a lista, os dois dividiriam cada item (base / 2); com ela, cada um fica com o item inteiro do próprio pedido
		expect(r.pagamentos).toEqual([
			expect.objectContaining({ vendedor: 4, base: 1000, comissao: 50 }),
			expect.objectContaining({ vendedor: 5, base: 500, comissao: 25 }),
		]);
		// Vendedor do pedido que não está na nota: o item volta a valer para todos os comissionados da nota
		n.produtos[1].vendedores = [99];
		const r2 = calcular(n, cat5());
		expect(r2.pagamentos.map((p) => [p.vendedor, p.base])).toEqual([[4, 1250], [5, 250]]);
	});

	test('por faturamento com AP: bloqueada enquanto houver parcela em aberto', () => {
		expect(calcular(nota({ em_aberto: 1 }), cat5(), { LIBER_COMIS: 'AP' }).pagamentos[0].liberado).toBe('N');
		expect(calcular(nota({ em_aberto: 0 }), cat5(), { LIBER_COMIS: 'AP' }).pagamentos[0].liberado).toBe('S');
	});

	test('por parcela: rateio pelo valor das parcelas; AP libera só a paga', () => {
		const parcelas = [
			{ codigo: 21, parcela: 1, valor: 1000, valor_pago: 1000, data_pgto: '2026-11-20', vencimento: '2026-12-10' },
			{ codigo: 22, parcela: 2, valor: 500, valor_pago: 0, vencimento: '2027-01-10' },
		];
		const r = calcular(nota({ parcelas }), cat5(), { TIPO_PGTO_COMIS: 'P', LIBER_COMIS: 'AP' });
		expect(r.pagamentos).toEqual([
			{ vendedor: 4, cod_rec: 21, vencimento: '2026-12-10', base: 1000, comissao: 50, liberado: 'S', data_lib: '2026-11-20' },
			{ vendedor: 4, cod_rec: 22, vencimento: '2027-01-10', base: 500, comissao: 25, liberado: 'N', data_lib: null },
		]);
		expect(r.itens).toHaveLength(4); // 2 itens × 2 parcelas
	});

	test('AC: cheque pendente bloqueia; cheque substituído por título pago libera na data dele', () => {
		const p = (cheque) => [{ codigo: 21, valor: 1500, valor_pago: 1500, data_pgto: '2026-11-20', vencimento: '2026-12-10', cheque }];
		const par = { TIPO_PGTO_COMIS: 'P', LIBER_COMIS: 'AC' };
		expect(calcular(nota({ parcelas: p({ pendente: true }) }), cat5(), par).pagamentos[0].liberado).toBe('N');
		expect(calcular(nota({ parcelas: p({ pendente: true, substituto_pago: '2026-11-25' }) }), cat5(), par).pagamentos[0]).toMatchObject({ liberado: 'S', data_lib: '2026-11-25' });
		expect(calcular(nota({ parcelas: p({ pendente: false }) }), cat5(), par).pagamentos[0]).toMatchObject({ liberado: 'S', data_lib: '2026-11-20' });
	});

	test('venda compartilhada: regra "C" com base dividida; sem regra "C", usa a "G"', () => {
		const vendedores = [{ codigo: 900, vendedor: 4, comissionado: 'S', tipo: 'V' }, { codigo: 901, vendedor: 6, comissionado: 'S', tipo: 'V' }];
		const comC = regras.preparar([regra(1), regra(2, { VENDA_COMPART: 'C', BASE_COMPART: 'D', COMISSAO: 3 })], []);
		const r = calcular(nota({ vendedores }), comC);
		expect(r.pagamentos.map((p) => [p.vendedor, p.base, p.comissao])).toEqual([[4, 750, 22.5], [6, 750, 22.5]]);
		const soG = regras.preparar([regra(1, { BASE_COMPART: 'R' })], []);
		expect(calcular(nota({ vendedores }), soG).pagamentos.map((p) => p.base)).toEqual([1500, 1500]);
	});

	test('com vendedor informado, só ele é recalculado, mas a divisão conta todos', () => {
		const vendedores = [{ codigo: 900, vendedor: 4, comissionado: 'S' }, { codigo: 901, vendedor: 6, comissionado: 'S' }];
		const r = calcular(nota({ vendedores }), cat5(), {}, { vendedor: 6 });
		expect(r.vendedores).toEqual([6]);
		expect(r.pagamentos).toHaveLength(1);
		expect(r.pagamentos[0]).toMatchObject({ vendedor: 6, base: 750 });
	});

	test('vendedor não comissionado não recebe (D2) e fica com o vend_nf zerado', () => {
		const vendedores = [{ codigo: 900, vendedor: 4, comissionado: 'N' }];
		const r = calcular(nota({ vendedores }), cat5());
		expect(r.itens).toHaveLength(0);
		expect(r.pagamentos).toHaveLength(0);
		expect(r.vendNf[0]).toMatchObject({ base_prod: 0, comis_prod: 0, comissionado: 'N' });
	});

	test('cortesia sem a marca da transação fica sem comissão; com a marca, comissiona', () => {
		const produtos = [{ item: 1, produto: 10, unitario: 100, quantidade: 10, desconto: 0, status: 'C', custo_medio: 60 }];
		expect(calcular(nota({ produtos }), cat5()).pagamentos).toHaveLength(0);
		expect(calcular(nota({ produtos, transacao: { cortesia_prod: 'S' } }), cat5()).pagamentos[0].comissao).toBe(50);
	});

	test('sem regra: nenhuma comissão gravada, nem zerada (N6)', () => {
		const r = calcular(nota(), regras.preparar([], []));
		expect(r.itens).toHaveLength(0);
		expect(r.pagamentos).toHaveLength(0);
	});

	test('devolução (transação D) é negativa também por faturamento (N5)', () => {
		const r = calcular(nota({ transacao: { tipo: 'D' } }), cat5());
		expect(r.pagamentos[0]).toMatchObject({ base: -1500, comissao: -75 });
	});

	test('devolução que referencia, por parcela, com "considerar origem": espelha as parcelas da origem com os valores novos (D8)', () => {
		const origem = {
			codigo: 50, total_nf: 3000, creditos: [],
			parcelas: [{ codigo: 31, valor: 2000 }, { codigo: 32, valor: 1000 }],
			pagamentos: [
				{ vend: 4, cod_rec: 31, vencimento: '2026-10-10', liberado: 'S', base: 2000, comissao: 100 },
				{ vend: 4, cod_rec: 32, vencimento: '2026-11-10', liberado: 'N', base: 1000, comissao: 50 },
			],
		};
		const r = calcular(nota({ transacao: { tipo: 'D', referenciar: 'S' }, origem, cabecalho: { nf_devolvida: 50 } }), cat5(), { TIPO_PGTO_COMIS: 'P' });
		expect(r.pagamentos).toEqual([
			{ vendedor: 4, cod_rec: 31, vencimento: '2026-10-10', base: -1000, comissao: -50, liberado: 'S', data_lib: '2026-11-10' },
			{ vendedor: 4, cod_rec: 32, vencimento: '2026-11-10', base: -500, comissao: -25, liberado: 'N', data_lib: null },
		]);
	});

	test('devolução que referencia procura a regra pela transação da venda de origem (D29)', () => {
		// regra só para a transação de venda 46 (empresa 1); a devolução usa a transação 4
		const cat = regras.preparar([regra(1, { APLIC_TRANS: 'E' })], [{ REGRA: 1, TIPO: 'T', COD_ITEM: 46, AUX: 1 }]);
		const origem = { codigo: 50, total_nf: 1500, transacao: 46, filial: 1, creditos: [], parcelas: [], pagamentos: [] };
		const devol = nota({ transacao: { tipo: 'D', referenciar: 'S' }, origem, cabecalho: { nf_devolvida: 50, transacao: 4 } });
		expect(calcular(devol, cat).pagamentos[0]).toMatchObject({ base: -1500, comissao: -75 });
		// sem a origem (ou numa devolução que não referencia) vale a transação da própria nota: sem regra
		expect(calcular(nota({ transacao: { tipo: 'D' }, cabecalho: { transacao: 4 } }), cat).pagamentos).toHaveLength(0);
	});

	test('crédito ao cliente: os itens da regra viram crédito e os demais continuam como comissão (N4/D6/D7)', () => {
		const cat = regras.preparar([regra(1), regra(2, { APLIC_PROD: 'E', GERAR_CREDITO: 'S', COMISSAO: 10 })], [{ REGRA: 2, TIPO: 'P', COD_ITEM: 10, AUX: 0 }]);
		const comCliente = [{ codigo: 900, vendedor: 4, comissionado: 'S', cliente_id: 300 }];
		const r = calcular(nota({ vendedores: comCliente }), cat);
		expect(r.creditos).toEqual([{ vendedor: 4, cliente: 300, tipo: 'C', valor: 100, regra: 2 }]);
		expect(r.pagamentos[0]).toMatchObject({ base: 500, comissao: 25 });
		// Sem cliente vinculado ao vendedor, a regra de crédito vira comissão (D19)
		const semCliente = calcular(nota(), cat);
		expect(semCliente.creditos).toEqual([]);
		expect(semCliente.pagamentos[0]).toMatchObject({ base: 1500, comissao: 125 });
	});

	test('item sem comissão depois de um item de crédito não herda a regra (D3)', () => {
		const cat = regras.preparar([regra(1, { GERAR_CREDITO: 'S' })], []);
		const produtos = [
			{ item: 1, produto: 10, unitario: 100, quantidade: 10, desconto: 0, status: '' },
			{ item: 2, produto: 11, unitario: 50, quantidade: 10, desconto: 0, status: 'R' },
		];
		const r = calcular(nota({ produtos, vendedores: [{ codigo: 900, vendedor: 4, comissionado: 'S', cliente_id: 300 }] }), cat);
		expect(r.itens).toEqual([expect.objectContaining({ item: 1, credito: 50, regra: 1 })]);
	});

	test('descontar ICMS tira o ICMS proporcional ao item (N3)', () => {
		const cat = regras.preparar([regra(1, { DESCONTAR_ICMS_BASE_CALCULO: 'S' })], []);
		const r = calcular(nota({ cabecalho: { valor_icms: 150, base_icms: 1500 } }), cat);
		expect(r.itens.map((i) => i.base)).toEqual([900, 450]);
	});

	test('faixa de valores usa o total do período do vendedor', () => {
		const cat = regras.preparar([regra(1, { COMISSAO_POR_FAIXA_DE_VALOR: 'S', COMISSAO: 1 })], [], [{ REGRA_COMISSAO_ID: 1, VALOR_ATE: 1000, PERCENTUAL_COMISSAO: 2 },
			{ REGRA_COMISSAO_ID: 1, VALOR_ATE: 100000, PERCENTUAL_COMISSAO: 4 }]);
		const r = calcular(nota(), cat, { COMISSAO_POR_FAIXA_DE_VALOR: 'S' }, { totalPeriodo: (vend) => (vend === 4 ? 5000 : 0) });
		expect(r.pagamentos[0].comissao).toBe(60);
	});
});

describe('Situação da nota', () => {
	test('paga, cancelada (também pela situação da NF-e), data inválida e transação sem comissão', () => {
		expect(situacao(null, 0)).toBe('nao_encontrada');
		expect(situacao(nota({ gravadas: { pagamentos: [{ vendedor: 4, paga: true }] } }), 0)).toBe('paga');
		expect(situacao(nota({ gravadas: { pagamentos: [{ vendedor: 4, paga: true }] } }), 6)).toBeNull();
		expect(situacao(nota({ cabecalho: { situacao_nfe: 'C' } }), 0)).toBe('cancelada');
		expect(situacao(nota({ cabecalho: { data_emissao: '2502-01-01' } }), 0)).toBe('data_invalida');
		expect(situacao(nota({ transacao: { comissao: 'N' } }), 0)).toBe('sem_comissao');
		expect(situacao(nota({ transacao: { comissao: 'N', referenciar: 'S', tipo: 'D' }, origem_comissao: 'S' }), 0)).toBeNull();
	});

	test('só a devolução que referencia herda a comissão da origem; simples faturamento segue a própria transação (D28)', () => {
		expect(situacao(nota({ transacao: { comissao: 'N', referenciar: 'S', tipo: 'O' }, origem_comissao: 'S' }), 0)).toBe('sem_comissao');
		expect(situacao(nota({ transacao: { comissao: 'S', referenciar: 'S', tipo: 'O' }, origem_comissao: 'N' }), 0)).toBeNull();
		expect(situacao(nota({ transacao: { comissao: 'S', referenciar: 'S', tipo: 'D' }, origem_comissao: 'N' }), 0)).toBe('sem_comissao');
	});
});
