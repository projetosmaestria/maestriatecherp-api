/*
 * Gerenciador de Comissão Marketplace: o cálculo da comissão do pedido (como o calcularComissao do desktop) — busca
 * das regras, prioridade, aplicação conjunta, coparticipação no desconto, frete e arredondamento.
 */
const calculo = require('../../services/vendas/gestao_comissao_marketplace/calculo');

const vazias = () => ({ empresas: new Set(), regioes: new Set(), formas: new Set(), vendedores: new Set(), produtos: new Set(), classificacoes: new Set(), marcas: new Set(), grupos: new Set(), subgrupos: new Set() });
let seq = 0;
const regra = (x = {}) => ({
	id: ++seq, tipo_regra: 'PRODUTO', ativo: true, inicio: '2026-01-01', fim: '2026-12-31', considerar_cancelamento: false, permitir_aplicacao_conjunta: false,
	aplic_empresa: 'G', aplic_regiao: 'G', aplic_formapgto: 'G', aplic_vendedor: 'G', aplic_produto: 'G', subaplic: 'N', perc_comissao: 10,
	frete_por_conta: 'C', perc_rateio_frete: 0, coparticipacao_desconto: 0, condicional: { grupo: 0, subgrupo: 0, marca: 0, class_fiscal: 0, fornecedor: 0 }, listas: vazias(), ...x,
});
const PEDIDO = { codigo: 10, filial: 1, vendedor: 7, data: '2026-06-10', forma_pagamento: 3, valor_frete: 50, cancelado: false, api: 'ANYMARKET' };
const ITEM = { sequencia: 1, produto: 100, total_liquido: 200, desconto: 0, grupo: 2, subgrupo: 5, marca: 8, class_fiscal: 9, fornecedores: new Set([30]) };

test('regra geral de produto: % sobre o valor líquido de cada item', () => {
	const r = calculo.calcularPedido(PEDIDO, [ITEM, { ...ITEM, sequencia: 2, produto: 101, total_liquido: 99.9 }], [regra({ perc_comissao: 11.5 })]);
	expect(r).toHaveLength(1);
	expect(r[0]).toMatchObject({ tipo: 'PRODUTO', api: 'ANYMARKET', vendedor: 7, base: 299.9, comissao: 34.49 });
	expect(r[0].itens.map((i) => [i.item, i.base, i.comissao])).toEqual([[1, 200, 23], [2, 99.9, 11.49]]);
});

test('validade pela data do pedido (vale no último dia), cancelado, inativa e região específica', () => {
	expect(calculo.aplica(regra({ fim: '2026-06-10' }), PEDIDO, ITEM)).toBe(true);
	expect(calculo.aplica(regra({ inicio: '2026-06-11' }), PEDIDO, ITEM)).toBe(false);
	expect(calculo.aplica(regra(), { ...PEDIDO, cancelado: true }, ITEM)).toBe(false);
	expect(calculo.aplica(regra({ considerar_cancelamento: true }), { ...PEDIDO, cancelado: true }, ITEM)).toBe(true);
	expect(calculo.aplica(regra({ ativo: false }), PEDIDO, ITEM)).toBe(false);
	const regiao = vazias(); regiao.regioes.add(1);
	expect(calculo.aplica(regra({ aplic_regiao: 'E', listas: regiao }), PEDIDO, ITEM)).toBe(false);
	expect(calculo.aplica(regra({ aplic_produto: 'N' }), PEDIDO, ITEM)).toBe(false);
});

test('listas específicas de vendedor, empresa, forma de pagamento e de produto (subgrupo com o grupo)', () => {
	const l = vazias();
	l.vendedores.add(7); l.empresas.add(1); l.formas.add(3); l.subgrupos.add('2/5');
	expect(calculo.aplica(regra({ aplic_vendedor: 'E', aplic_empresa: 'E', aplic_formapgto: 'E', aplic_produto: 'E', subaplic: 'S', listas: l }), PEDIDO, ITEM)).toBe(true);
	expect(calculo.aplica(regra({ aplic_vendedor: 'E', listas: l }), { ...PEDIDO, vendedor: 8 }, ITEM)).toBe(false);
	expect(calculo.aplica(regra({ aplic_produto: 'E', subaplic: 'S', listas: l }), PEDIDO, { ...ITEM, grupo: 3 })).toBe(false);
	const c = { grupo: 2, subgrupo: 0, marca: 8, class_fiscal: 0, fornecedor: 30 };
	expect(calculo.aplica(regra({ aplic_produto: 'C', condicional: c }), PEDIDO, ITEM)).toBe(true);
	expect(calculo.aplica(regra({ aplic_produto: 'C', condicional: { ...c, fornecedor: 31 } }), PEDIDO, ITEM)).toBe(false);
});

test('prioridade: específica antes da condicional e da geral; sem aplicação conjunta vale só a primeira', () => {
	const l = vazias(); l.produtos.add(100);
	const geral = regra({ perc_comissao: 5 });
	const especifica = regra({ perc_comissao: 20, aplic_produto: 'E', subaplic: 'P', listas: l });
	const r = calculo.calcularPedido(PEDIDO, [ITEM], [geral, especifica]);
	expect(r[0].itens.map((i) => i.regra)).toEqual([especifica.id]);
	expect(r[0].comissao).toBe(40);
});

test('aplicação conjunta: soma as regras que permitem; a que não permite, depois da primeira, fica de fora', () => {
	const a = regra({ perc_comissao: 10, aplic_vendedor: 'E', permitir_aplicacao_conjunta: true, listas: (() => { const l = vazias(); l.vendedores.add(7); return l; })() });
	const b = regra({ perc_comissao: 2, permitir_aplicacao_conjunta: true });
	const c = regra({ perc_comissao: 1, permitir_aplicacao_conjunta: false });
	const r = calculo.calcularPedido(PEDIDO, [ITEM], [c, b, a]);
	expect(r[0].itens.map((i) => i.regra)).toEqual([a.id, b.id]);
	expect(r[0].comissao).toBe(24);
});

test('coparticipação no desconto vira outro lançamento de produto', () => {
	const r = calculo.calcularPedido(PEDIDO, [{ ...ITEM, desconto: 30 }], [regra({ perc_comissao: 10, coparticipacao_desconto: 50 })]);
	expect(r.map((x) => [x.tipo, x.base, x.comissao])).toEqual([['PRODUTO', 200, 20], ['PRODUTO', 30, 15]]);
});

test('frete: canal = % da regra, rateado = % de rateio, empresa = nada; só a primeira regra que achar itens', () => {
	const canal = regra({ tipo_regra: 'FRETE', perc_comissao: 18 });
	expect(calculo.calcularPedido(PEDIDO, [ITEM], [canal]).map((x) => [x.tipo, x.base, x.comissao])).toEqual([['FRETE', 50, 9]]);
	const rateado = regra({ tipo_regra: 'FRETE', frete_por_conta: 'R', perc_rateio_frete: 40 });
	expect(calculo.calcularPedido(PEDIDO, [ITEM, { ...ITEM, sequencia: 2 }], [rateado])[0]).toMatchObject({ base: 50, comissao: 20 });
	expect(calculo.calcularPedido(PEDIDO, [ITEM], [regra({ tipo_regra: 'FRETE', frete_por_conta: 'E' })])).toEqual([]);
	expect(calculo.calcularPedido({ ...PEDIDO, valor_frete: 0 }, [ITEM], [canal])).toEqual([]);
});

test('arredondamento como o banco: meio centavo para cima', () => {
	const r = calculo.calcularPedido(PEDIDO, [{ ...ITEM, total_liquido: 593 }], [regra({ perc_comissao: 11.5 })]);
	expect(r[0].comissao).toBe(68.2);
	expect(calculo.centavos(-29.755)).toBe(-29.76);
});

test('API do pedido na ordem do desktop; Xkey Marketplace pelo PLUG4MARKET_ID', () => {
	expect(calculo.apiDoPedido({ precode: 'S', anymarket: 'S' })).toBe('PRECODE');
	expect(calculo.apiDoPedido({ plug4market_id: ' 123 ' })).toBe('PLUG4MARKET');
	expect(calculo.apiDoPedido({ anymarket: 'S' })).toBe('ANYMARKET');
	expect(calculo.apiDoPedido({})).toBe('PRECODE');
});
