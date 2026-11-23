/*
 * Preço de venda do item para o cliente (services/precos/venda.js) — etapa 2 do lançamento de orçamento (decisões 1, 2
 * e 3 de 20/11/2026, docs/vendas_orcamento_comparacao/). Funções puras, sem banco. Os casos foram montados seguindo à
 * mão as contas do desktop (../newsax/Forms And Units/VENDAS/CadOrcamentos.pas): LocalizaProdutos 8862-9160 (preço do
 * item), LocalizaServicos 9286-9300 (serviço), o recálculo da troca da forma 5395-5540 (mínimo = preço do cliente ×
 * (1 − desconto máximo)) e FuncoesVendas.pas PercDescMax. Onde a web corrige um defeito do desktop o teste diz qual.
 * Rodar: npx jest test/precos/venda.test.js
 */
const { calcularProduto, calcularServico, promocaoValida } = require('../../services/precos/venda');

const HOJE = '2026-11-20';
const base = (x = {}) => ({
	tabela: { codigo: 1, descricao: 'Varejo', preco: 100, promocao: 0, promocionalMarcado: 'N', validProm: '', precoMinimo: 0, precoMinimoPromocao: 0, ...(x.tabela || {}) },
	produto: { indexado: false, usarDesc: false, ...(x.produto || {}) },
	unidade: { item: 1, sigla: 'UN', fatorVal: 1, ...(x.unidade || {}) },
	descontoMaximoUnidade: x.descontoMaximoUnidade === undefined ? null : x.descontoMaximoUnidade,
	indice: x.indice || 0,
	cliente: { percDesc: 0, percAcresc: 0, valFator: 0, descontoProduto: 0, ...(x.cliente || {}) },
	forma: x.forma === undefined ? null : x.forma,
	parametros: { aplicarDescontoCliente: 'I', promDireta: 'S', ...(x.parametros || {}) },
	hoje: HOJE, casas: x.casas || 2,
});
const forma = (x = {}) => ({ codigo: 3, descricao: '30/60', desconto: 0, acrescimo: 0, descMaximo: 100, ...x });

describe('preço do produto (ordem do desktop)', () => {
	test('preço da tabela, sem cliente nem forma: o mesmo da tabela, sem desconto além dos automáticos', () => {
		const r = calcularProduto(base());
		expect(r.unitario).toBe(100);
		expect(r.desconto_perc).toBe(0);
		// LocalizaProdutos sem USAR_DESC e sem forma: VAL_MIN := PRECO
		expect(r.minimo_unitario).toBe(100);
		expect(r.desconto_maximo_fonte).toBe('sem_forma');
	});

	test('fator da unidade, acréscimo da forma e descontos do cliente e da forma somados sobre o mesmo preço (CX com 12)', () => {
		// Desktop: 10 × 12 = 120; ValDesc = 120 × (5 + 2)% = 8,40; ValJuros = 120 × 3% = 3,60; 120 + 3,60 − 8,40 = 115,20
		const r = calcularProduto(base({
			tabela: { preco: 10 }, unidade: { sigla: 'CX', fatorVal: 12 }, cliente: { percDesc: 5 }, forma: forma({ desconto: 2, acrescimo: 3, descMaximo: 10 }),
		}));
		expect(r.unitario).toBe(115.2);
		expect(r.preco_lista).toBe(120);
		expect(r.desconto_perc).toBe(0);
		// Recálculo da forma (5509-5527): mínimo = preço do cliente × (1 − 10%) = 103,68
		expect(r.minimo_unitario).toBe(103.68);
		expect(r.desconto_maximo_perc).toBe(10);
		expect(r.desconto_maximo_fonte).toBe('forma');
		expect(r.origem.map((o) => o.tipo)).toEqual(['tabela', 'unidade', 'acrescimo_forma', 'desconto_cliente', 'desconto_forma']);
	});

	test('fator do cliente (VAL_FATOR) multiplica o preço', () => {
		expect(calcularProduto(base({ cliente: { valFator: 1.1 } })).unitario).toBe(110);
		// VAL_FATOR zero = sem fator (o desktop só multiplica quando > 0)
		expect(calcularProduto(base({ cliente: { valFator: 0 } })).unitario).toBe(100);
	});

	test('produto indexado: preço × índice; índice zerado não zera o preço (correção)', () => {
		expect(calcularProduto(base({ tabela: { preco: 10 }, produto: { indexado: true }, indice: 5.4 })).unitario).toBe(54);
		expect(calcularProduto(base({ tabela: { preco: 10 }, produto: { indexado: true }, indice: 0 })).unitario).toBe(10);
	});

	test('APLICAR_DESCONTO_CLIENTE = E: o desconto do cliente vai para o desconto do item; o da forma não se perde (correção)', () => {
		const r = calcularProduto(base({ cliente: { percDesc: 5 }, forma: forma({ desconto: 2 }), parametros: { aplicarDescontoCliente: 'E' } }));
		expect(r.unitario).toBe(100);
		expect(r.desconto_perc).toBe(7);
	});

	test('só a forma tem desconto: vai para o desconto do item (somenteDescontoFormaPagamento do desktop)', () => {
		const r = calcularProduto(base({ forma: forma({ desconto: 3 }) }));
		expect(r.unitario).toBe(100);
		expect(r.desconto_perc).toBe(3);
	});

	test('desconto do produto para o cliente (desc_prod) no desconto do item, junto com o desconto do cliente no preço', () => {
		const r = calcularProduto(base({ cliente: { percDesc: 5, descontoProduto: 4 }, forma: forma({ descMaximo: 10 }) }));
		expect(r.unitario).toBe(95);
		expect(r.desconto_perc).toBe(4);
		// O máximo vale por cima dos automáticos: 95 × 0,96 = 91,20; × 0,90 = 82,08
		expect(r.minimo_unitario).toBe(82.08);
	});
});

describe('promoção', () => {
	const promo = { promocao: 80, promocionalMarcado: 'S', validProm: '2026-11-30' };
	test('promoção direta: preço promocional, sem os descontos automáticos, com os acréscimos', () => {
		// Desktop: PRECO_VENDA = 80; ValDesc = 0 (promoção); juros 2% → 81,60
		const r = calcularProduto(base({ tabela: promo, cliente: { percDesc: 5 }, forma: forma({ acrescimo: 2 }) }));
		expect(r.unitario).toBe(81.6);
		expect(r.promocao).toBe(true);
		// PRECO_MINIMO_PROMOCAO zerado: não libera desconto (o desktop liberava tudo — correção)
		expect(r.minimo_unitario).toBe(81.6);
		expect(r.desconto_maximo_fonte).toBe('promocao');
	});

	test('preço mínimo da promoção com o fator da unidade (o desktop usava o da unidade base — correção)', () => {
		const r = calcularProduto(base({ tabela: { ...promo, precoMinimoPromocao: 76 }, unidade: { sigla: 'CX', fatorVal: 6 } }));
		expect(r.unitario).toBe(480);
		expect(r.minimo_unitario).toBe(456);
		expect(r.desconto_maximo_perc).toBe(5);
	});

	test('promoção vencida ou não marcada não vale', () => {
		expect(calcularProduto(base({ tabela: { ...promo, validProm: '2026-11-19' } })).unitario).toBe(100);
		expect(calcularProduto(base({ tabela: { ...promo, promocionalMarcado: 'N' } })).unitario).toBe(100);
		expect(promocaoValida({ ...promo, validProm: '1899-12-30' }, HOJE)).toBe(true);
	});

	test('PROM_DIRETA = N: sai pelo preço normal e o desconto pode ir até a promoção', () => {
		const r = calcularProduto(base({ tabela: promo, cliente: { percDesc: 5 }, parametros: { promDireta: 'N' } }));
		expect(r.unitario).toBe(95);
		expect(r.promocao).toBe(false);
		expect(r.promocao_disponivel).toBe(true);
		expect(r.minimo_unitario).toBe(80);
	});
});

describe('desconto máximo e preço mínimo', () => {
	test('USAR_DESC = S: desconto máximo do produto na tabela e unidade do item (descmax_prod), não o da forma', () => {
		const r = calcularProduto(base({ produto: { usarDesc: true }, descontoMaximoUnidade: { perc: 8 }, forma: forma({ descMaximo: 50 }) }));
		expect(r.minimo_unitario).toBe(92);
		expect(r.desconto_maximo_fonte).toBe('produto');
	});

	test('USAR_DESC = S na caixa: mínimo com o fator da unidade (o desktop usava PRECO_MINIMO da unidade base — correção)', () => {
		const r = calcularProduto(base({ produto: { usarDesc: true }, unidade: { sigla: 'CX', fatorVal: 12 }, descontoMaximoUnidade: { perc: 8 } }));
		expect(r.unitario).toBe(1200);
		expect(r.minimo_unitario).toBe(1104);
	});

	test('USAR_DESC = S sem desconto da unidade: usa PRECO_MINIMO da linha; sem nenhum, nenhum desconto', () => {
		expect(calcularProduto(base({ tabela: { precoMinimo: 90 }, produto: { usarDesc: true } })).minimo_unitario).toBe(90);
		// PRECO_MINIMO zerado não libera desconto ilimitado (correção do desktop)
		expect(calcularProduto(base({ produto: { usarDesc: true } })).minimo_unitario).toBe(100);
	});

	test('forma com DESC_MAXIMO 100 = sem limite; 0 = sem desconto', () => {
		expect(calcularProduto(base({ forma: forma({ descMaximo: 100 }) })).minimo_unitario).toBe(0);
		expect(calcularProduto(base({ forma: forma({ descMaximo: 0 }) })).minimo_unitario).toBe(100);
	});

	test('produto sem preço na tabela: unitário 0 e sem mínimo', () => {
		const r = calcularProduto(base({ tabela: { preco: 0 } }));
		expect(r.sem_preco).toBe(true);
		expect(r.unitario).toBe(0);
		expect(r.minimo_unitario).toBe(0);
	});

	test('casas do valor unitário da empresa', () => {
		const r = calcularProduto(base({ tabela: { preco: 10.12345 }, casas: 4 }));
		expect(r.unitario).toBe(10.1235);
	});
});

describe('serviço', () => {
	test('acréscimo e, sobre ele, os descontos do cliente e da forma (LocalizaServicos)', () => {
		// 200 + 2% = 204; 204 − (5 + 3)% = 187,68
		const r = calcularServico({ valor: 200, cliente: { percDesc: 5 }, forma: forma({ acrescimo: 2, desconto: 3, descMaximo: 10 }), parametros: {} });
		expect(r.unitario).toBe(187.68);
		expect(r.minimo_unitario).toBe(168.91);
	});
	test('com E o desconto do cliente vai para o desconto do item; sem forma, sem limite', () => {
		const r = calcularServico({ valor: 200, cliente: { percDesc: 5 }, forma: null, parametros: { aplicarDescontoCliente: 'E' } });
		expect(r.unitario).toBe(200);
		expect(r.desconto_perc).toBe(5);
		expect(r.minimo_unitario).toBe(0);
	});
});
