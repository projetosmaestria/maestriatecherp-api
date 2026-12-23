/*
 * Testes do ressarcimento de ICMS ST: regras de cálculo (services/contabil/ressarcimento_st/regras.js) e leitura do XML.
 * O exemplo de 36,00 por unidade (30,60 + 5,40) é o do manual da Receita Estadual do RS (v4.0, item 6.1).
 * Rodar: npx jest test/contabil/ressarcimento_st.test.js
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn((f) => f('t')), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo' }));

const regras = require('../../services/contabil/ressarcimento_st/regras');
const pr = require('../../services/contabil/ressarcimento_st/regras_pr');
const { gruposIcms } = require('../../services/contabil/ressarcimento_st/leitura');

const entrada = (id, data, quantidade, extra = {}) => ({ id, produto: 1, data, quantidade, saldo: quantidade, origem: 'NOTA', valor_icms: quantidade * 30.6, valor_st: quantidade * 5.4, valor_fcp_st: 0, ...extra });
const saida = (id_mvto, data, quantidade) => ({ id_mvto, produto: 1, data, quantidade });
const soma = (l, c) => Math.round(l.reduce((s, x) => s + x[c], 0) * 100) / 100;

describe('motivo da saída', () => {
	test('RS: outra UF, exportação e interna com nova ST', () => {
		expect(regras.motivoDaSaida('6.102', 0, 'RS')).toBe('SAIDA_OUTRA_UF');
		expect(regras.motivoDaSaida('6.403', 10, 'RS')).toBe('SAIDA_OUTRA_UF');
		expect(regras.motivoDaSaida('7102', 0, 'RS')).toBe('EXPORTACAO');
		expect(regras.motivoDaSaida('5403', 10, 'RS')).toBe('SAIDA_INTERNA_NOVA_ST');
		expect(regras.motivoDaSaida('5403', 0, 'RS')).toBeNull();
	});
	test('devolução, remessa, combustível e venda interna não dão direito', () => {
		for (const c of ['6202', '6411', '6901', '6949', '6655', '5102', '5405', '7211', '']) expect(regras.motivoDaSaida(c, 10, 'RS')).toBeNull();
	});
	test('PR e SC só com a saída para outra UF', () => {
		for (const uf of ['PR', 'SC']) {
			expect(regras.motivoDaSaida('6108', 0, uf)).toBe('SAIDA_OUTRA_UF');
			expect(regras.motivoDaSaida('7102', 0, uf)).toBeNull();
			expect(regras.motivoDaSaida('5403', 10, uf)).toBeNull();
		}
		expect(regras.motivoDaSaida('6102', 0, 'SP')).toBeNull();
	});
});

test('CST com ST retido antes', () => {
	for (const c of ['060', '60', '260', '500', '0500', '2500']) expect(regras.stRetidoAntes(c)).toBe(true);
	for (const c of ['010', '000', '0102', '0900', '560X'.slice(0, 2), '', '0600']) expect(regras.stRetidoAntes(c)).toBe(false);
});

describe('valores da compra', () => {
	test('ST destacado: a alíquota sai dos valores, não de ALIQ_SUBST', () => {
		const v = regras.valoresDaEntrada({ cst: '110', total: 50.53, base_icms: 58.1, valor_icms: 2.32, base_subst: 68.02, valor_subst: 9.92, aliq_subst: 14 });
		expect(v).toMatchObject({ origem: 'NOTA', responsavel: 'REMETENTE_DIRETO', valor_icms: 2.32, valor_st: 9.92 });
		expect(v.aliquota_st).toBeCloseTo(18, 1);
	});
	test('fornecedor do Simples: o ICMS próprio vem da alíquota interna do XML; sem ela, pendente', () => {
		const item = { cst: '290', total: 932.54, base_icms: 947.64, valor_icms: 0, base_subst: 1109.43, valor_subst: 161.79 };
		expect(regras.valoresDaEntrada(item, { xml: { aliquota_interna: 18 } })).toMatchObject({ origem: 'NOTA', aliquota_st: 18, valor_icms: 37.91, valor_st: 161.79 });
		expect(regras.valoresDaEntrada(item).origem).toBe('PENDENTE');
		expect(regras.valoresDaEntrada(item, { xml: { aliquota_interna: 10 } }).origem).toBe('PENDENTE');
	});
	test('ST retido antes: exemplo do manual do RS, 30,60 + 5,40 por unidade', () => {
		const v = regras.valoresDaEntrada({ cst: '060', total: 17000 }, { xml: { base_retida: 20000, aliquota_retida: 18 } });
		expect(v).toMatchObject({ origem: 'XML', responsavel: 'REMETENTE_INDIRETO', valor_icms: 3060, valor_st: 540 });
	});
	test('comprada acima da base da retenção: o ICMS próprio para na base e o ST não fica negativo', () => {
		expect(regras.valoresDaEntrada({ cst: '060', total: 300 }, { xml: { base_retida: 200, aliquota_retida: 18 } })).toMatchObject({ valor_icms: 36, valor_st: 0 });
	});
	test('sem XML fica pendente; compra sem ST não entra; guia usa a alíquota informada', () => {
		expect(regras.valoresDaEntrada({ cst: '060', total: 100 }).origem).toBe('PENDENTE');
		expect(regras.valoresDaEntrada({ cst: '000', total: 100, valor_icms: 12 })).toBeNull();
		expect(regras.valoresDaEntrada({ cst: '000', total: 100, base_icms: 100, valor_icms: 12 }, { guia: { valor: 15, aliquota: 18 } })).toMatchObject({ origem: 'GUIA', responsavel: 'PROPRIO_DECLARANTE', base_st: 150, valor_icms: 12, valor_st: 15 });
	});
});

describe('RS: últimas entradas', () => {
	test('exemplo do manual: 50 de 100 unidades = 1.800,00', () => {
		const [i] = regras.calcular('RS', [saida(1, '2026-01-13', 50)], [entrada(1, '2026-01-02', 100)]);
		expect(i).toMatchObject({ situacao: 'CALCULADO', valor_icms: 1530, valor_st: 270 });
	});
	test('quatro entradas: completa sempre a quantidade que falta (o desktop errava a partir da terceira)', () => {
		const e = [entrada(1, '2026-01-01', 10), entrada(2, '2026-01-02', 10), entrada(3, '2026-01-03', 10), entrada(4, '2026-01-04', 10)];
		const [i] = regras.calcular('RS', [saida(1, '2026-01-10', 35)], e);
		expect(i.consumo.map((c) => [c.id_entrada, c.quantidade])).toEqual([[4, 10], [3, 10], [2, 10], [1, 5]]);
		expect(soma(i.consumo, 'quantidade')).toBe(35);
	});
	test('a entrada usada numa saída não serve à seguinte, e entrada posterior à saída não conta', () => {
		const itens = regras.calcular('RS', [saida(2, '2026-01-12', 8), saida(1, '2026-01-10', 8)], [entrada(1, '2026-01-01', 10), entrada(2, '2026-01-11', 4)]);
		expect(itens[0]).toMatchObject({ id_mvto: 1, situacao: 'CALCULADO' });
		expect(itens[0].consumo.map((c) => c.id_entrada)).toEqual([1]);
		expect(itens[1]).toMatchObject({ id_mvto: 2, situacao: 'SALDO_INSUFICIENTE', consumo: [], valor_st: 0 });
	});
	test('entrada sem valor deixa o item pendente, sem pular para uma mais antiga nem gastar saldo', () => {
		const e = [entrada(1, '2026-01-01', 100), entrada(2, '2026-01-05', 5, { origem: 'PENDENTE', valor_icms: 0, valor_st: 0 })];
		const [i] = regras.calcular('RS', [saida(1, '2026-01-10', 10)], e);
		expect(i).toMatchObject({ situacao: 'ENTRADA_SEM_VALOR', entradas_pendentes: [2], consumo: [] });
	});
	test('FCP soma no ST no RS e fica separado em SC', () => {
		const e = [entrada(1, '2026-01-01', 10, { valor_fcp_st: 20 })];
		expect(regras.calcular('RS', [saida(1, '2026-01-10', 5)], e)[0]).toMatchObject({ valor_st: 37, valor_fcp_st: 0 });
		expect(regras.calcular('SC', [saida(1, '2026-01-10', 5)], e, { mes: '2026-01' })[0]).toMatchObject({ valor_st: 27, valor_fcp_st: 10 });
	});
});

describe('SC: média ponderada', () => {
	const e = [entrada(1, '2025-12-10', 10, { valor_icms: 100, valor_st: 50 }), entrada(2, '2026-01-05', 10, { valor_icms: 200, valor_st: 100 }), entrada(3, '2026-01-20', 30, { valor_icms: 900, valor_st: 300 })];
	test('só as entradas do mês quando cobrem as saídas', () => {
		const [i] = regras.calcular('SC', [saida(1, '2026-01-10', 4)], e, { mes: '2026-01', totalSaidas: new Map([[1, 40]]) });
		expect(i).toMatchObject({ valor_icms: 110, valor_st: 40 });
		expect(i.consumo.map((c) => c.id_entrada).sort()).toEqual([2, 3]);
	});
	test('busca o mês anterior quando as saídas do mês passam das entradas', () => {
		const [i] = regras.calcular('SC', [saida(1, '2026-01-10', 5)], e, { mes: '2026-01', totalSaidas: new Map([[1, 41]]) });
		expect(i).toMatchObject({ valor_icms: 120, valor_st: 45 });
		expect(i.consumo).toHaveLength(3);
	});
	test('entradas que não cobrem as saídas ficam pendentes', () => {
		expect(regras.calcular('SC', [saida(1, '2026-01-10', 5)], e, { mes: '2026-01', totalSaidas: new Map([[1, 51]]) })[0].situacao).toBe('SALDO_INSUFICIENTE');
	});
	test('as partes somam o valor do item, sem diferença de centavos', () => {
		const l = [entrada(1, '2026-01-01', 3, { valor_icms: 10, valor_st: 1 }), entrada(2, '2026-01-02', 3, { valor_icms: 10.01, valor_st: 1 }), entrada(3, '2026-01-03', 1, { valor_icms: 3.33, valor_st: 0.34 })];
		const [i] = regras.calcular('SC', [saida(1, '2026-01-10', 1)], l, { mes: '2026-01' });
		expect(i.valor_icms).toBe(3.33);
		expect(soma(i.consumo, 'valor_icms')).toBe(i.valor_icms);
		expect(soma(i.consumo, 'valor_st')).toBe(i.valor_st);
	});
});

test('XML: base retida, alíquota sem o FCP e alíquota interna do Simples', () => {
	const det = (item, icms) => `<det nItem="${item}"><prod><vProd>100.00</vProd></prod><imposto><ICMS>${icms}</ICMS></imposto></det>`;
	const xml = `<nfeProc><NFe><infNFe>${det(1, '<ICMS60><orig>0</orig><CST>60</CST><vBCSTRet>150.00</vBCSTRet><pST>20.00</pST><vICMSSTRet>10.00</vICMSSTRet><pFCPSTRet>2.00</pFCPSTRet><vFCPSTRet>3.00</vFCPSTRet></ICMS60>')}${det(2, '<ICMSSN202><CSOSN>202</CSOSN><pICMSST>18.00</pICMSST></ICMSSN202>')}${det(3, '<ICMS60><CST>60</CST><vBCSTRet>200.00</vBCSTRet><vICMSSubstituto>24.00</vICMSSubstituto><vICMSSTRet>12.00</vICMSSTRet></ICMS60>')}${det(4, '<ICMS60><CST>60</CST></ICMS60>')}</infNFe></NFe></nfeProc>`;
	const g = gruposIcms(xml);
	expect(g[0]).toMatchObject({ item: 1, base_retida: 150, aliquota_retida: 18, fcp_retido: 3 });
	expect(g[1].aliquota_interna).toBe(18);
	expect(g[2].aliquota_retida).toBe(18);
	expect(g[3]).toMatchObject({ base_retida: 0, aliquota_retida: 0 });
});

describe('PR: contas do ADRC-ST', () => {
	const compra = (id, data, quantidade, x = {}) => ({ id, produto: 1, data, quantidade, quantidade_devolvida: 0, origem: 'NOTA', base_st: quantidade * 10, valor_icms: quantidade, valor_st: quantidade * 0.8, valor_fcp_st: 0, ...x });
	const venda = (id_mvto, quantidade, x = {}) => ({ id_mvto, id_nota: id_mvto, numero: id_mvto, produto: 1, data: '2026-01-10', cfop: '6102', quantidade, quantidade_devolvida: 0, icms_destacado: 12, ...x });
	const calcular = (saidas, entradas) => pr.calcular('PR', saidas, entradas, { mes: '2026-01' });

	test('a média por unidade tem 2 casas: 1.000 unidades a 1,234 dão 1.230,00', () => {
		const [i] = calcular([venda(1, 1000)], [compra(1, '2026-01-02', 1000, { valor_icms: 1000, valor_st: 234 })]);
		expect(i.situacao).toBe('CALCULADO');
		expect(Math.round((i.valor_icms + i.valor_st) * 100) / 100).toBe(1230);
		expect(i.valor_icms).toBe(996.76);
	});
	test('itens e compras somam o total do produto, sem diferença de centavos nem parte negativa', () => {
		const e = [compra(1, '2026-01-02', 3, { valor_icms: 10, valor_st: 1 }), compra(2, '2026-01-03', 3, { valor_icms: 10.01, valor_st: 1 }), compra(3, '2026-01-04', 1, { valor_icms: 3.33, valor_st: 0.34 })];
		const s = [venda(1, 1), venda(2, 0.333), venda(3, 2.5)];
		const itens = calcular(s, e);
		const t = pr.totaisDoProduto(s, e);
		expect(Math.round((soma(itens, 'valor_icms') + soma(itens, 'valor_st')) * 100) / 100).toBe(t.recuperar);
		for (const i of itens) {
			for (const c of ['valor_icms', 'valor_st']) expect(soma(i.consumo, c)).toBe(i[c]);
			for (const c of i.consumo) expect(Math.min(c.valor_icms, c.valor_st, c.quantidade)).toBeGreaterThanOrEqual(0);
			expect(i.consumo.reduce((x, c) => x + c.quantidade, 0)).toBeCloseTo(i.quantidade, 6);
		}
	});
	test('Fecop: 2% da base média, à parte do valor a recuperar', () => {
		const t = pr.totaisDoProduto([venda(1, 5)], [compra(1, '2026-01-02', 10, { base_st: 1000, valor_icms: 100, valor_st: 80, valor_fcp_st: 20 })]);
		expect(t).toMatchObject({ base_media: 100, imposto_medio: 20, confronto: 100, fecop: 10, recuperar: 90 });
	});
	test('devoluções do mês abatem a compra e a venda', () => {
		const t = pr.totaisDoProduto([venda(1, 5, { quantidade_devolvida: 2 })], [compra(1, '2026-01-02', 10, { quantidade_devolvida: 4 })]);
		expect(t).toMatchObject({ entrada: 6, saida: 3, imposto_medio: 1.8, recuperar: 5.4 });
	});
	test('venda sem ICMS destacado não entra, exceto Zona Franca, e não segura o mês', () => {
		const itens = calcular([venda(1, 1, { icms_destacado: 0 }), venda(2, 1), venda(3, 1, { icms_destacado: 0, cfop: '6110' })], [compra(1, '2026-01-02', 10)]);
		expect(itens.map((i) => [i.id_mvto, i.situacao])).toEqual([[1, 'SEM_ICMS_DESTACADO'], [2, 'CALCULADO'], [3, 'CALCULADO']]);
		expect(itens[0]).toMatchObject({ valor_st: 0, consumo: [] });
	});
	test('busca o mês anterior só para cobrir as vendas declaradas, já sem as devoluções', () => {
		const e = [compra(1, '2025-12-10', 10), compra(2, '2026-01-05', 4), compra(3, '2026-02-01', 90)];
		const ids = (s) => calcular(s, e)[0].consumo.map((c) => c.id_entrada);
		expect(ids([venda(1, 4)])).toEqual([2]);
		expect(ids([venda(1, 6, { quantidade_devolvida: 2 })])).toEqual([2]);
		expect(ids([venda(1, 5)])).toEqual([2, 1]);
		expect(calcular([venda(1, 15)], e)[0].situacao).toBe('SALDO_INSUFICIENTE');
	});
	test('compra do mês sem valor deixa os itens do produto pendentes', () => {
		expect(calcular([venda(1, 1)], [compra(1, '2026-01-02', 5), compra(2, '2026-01-03', 5, { origem: 'PENDENTE' })])[0]).toMatchObject({ situacao: 'ENTRADA_SEM_VALOR', entradas_pendentes: [2] });
	});
	test('devolução total: item sem valor, sem erro', () => {
		expect(calcular([venda(1, 5, { quantidade_devolvida: 5 })], [compra(1, '2026-01-02', 5)])[0]).toMatchObject({ situacao: 'CALCULADO', valor_icms: 0, valor_st: 0 });
	});
	test('devolução procura a origem no item, no cabeçalho e nas notas referidas, e respeita o mês', () => {
		const itens = [venda(1, 5), venda(2, 3), venda(3, 4, { data: '2025-12-20' })];
		const d = (numero, quantidade, x) => ({ numero, produto: 1, quantidade, data: '2026-01-20', nota_item: 0, nota_cabecalho: 0, notas_referidas: [], ...x });
		const r = pr.casarDevolucoes([d(90, 2, { nota_item: 1, nota_cabecalho: 2 }), d(91, 9, { nota_cabecalho: 2 }), d(92, 1, { notas_referidas: ['1'] }), d(93, 1, { nota_item: 3 }), d(94, 1), d(95, 1, { nota_item: 77 })], itens);
		expect([...r.porItem]).toEqual([[1, 3], [2, 3]]);
		expect(r).toMatchObject({ outroMes: [93], semOrigem: [94], outraNota: [{ numero: 95, origens: [77] }] });
	});
	test('alíquota sobre o valor da compra, ou sobre a base reduzida', () => {
		expect(pr.valoresPelaCompra({ total: 1000, aliquota: 19.5 })).toMatchObject({ origem: 'VALOR_COMPRA', base_st: 1000, valor_icms: 195, valor_st: 0 });
		expect(pr.valoresPelaCompra({ total: 1000, base_reduzida: 600, aliquota: 19.5 })).toMatchObject({ base_st: 600, valor_icms: 117 });
	});
});
