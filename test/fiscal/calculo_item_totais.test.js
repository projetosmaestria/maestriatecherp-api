/*
 * Item completo, totais da nota e calcularProdutos (services/fiscal/tributacao/calculo/item.js, totais.js e
 * produtos.js) com o banco simulado. Contas conferidas à mão no comentário de cada teste. Rodar: npx jest test/fiscal
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => 'teste_publico', PRI: () => 'teste_principal', FIN: () => 'teste_financeiro',
	consultar: jest.fn(), primeira: jest.fn(),
}));

const banco = require('../../services/fiscal/tributacao/banco');
const { calcularItem } = require('../../services/fiscal/tributacao/calculo/item');
const { calcularTotais } = require('../../services/fiscal/tributacao/calculo/totais');
const { calcularProdutos } = require('../../services/fiscal/tributacao/produtos');
const regraIcms = require('../../services/fiscal/tributacao/regras/icms');
const regraIpi = require('../../services/fiscal/tributacao/regras/ipi');
const regraFcp = require('../../services/fiscal/tributacao/regras/fcp');
const regraCofins = require('../../services/fiscal/tributacao/regras/cofins');
const { montarCabecalho } = require('../../services/fiscal/tributacao/contexto');

const EMPRESA = { FILIAL: 1, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'I', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 3550308, INDICADOR_PRESENCA: 0, FRETE: 'C', TIPO_DESC_TRIBUT: 'E' };
const TRANSACAO = { ID: 1, CODIGO: 18, TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N' };
const cliente = (campos = {}) => ({ CODIGO: 10, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'R', REGIME_TRIBUT: 'N', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 3550308, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: -1, FRETE: 'C', ...campos });
const ctxDe = (cli = {}, emp = {}) => montarCabecalho({ empresa: { ...EMPRESA, ...emp }, parceiro: cliente(cli), tipoParceiro: 'C', transacao: TRANSACAO });

const PIS_COFINS = { ...regraCofins.semRegra(), regraId: 4, cstPis: '01', cstCofins: '01', aliquotaPis: 1.65, aliquotaCofins: 7.6, indiceIncidenciaPis: 1, indiceIncidenciaCofins: 1, ipiNaBasePis: true, ipiNaBaseCofins: true, iiNaBasePis: true, iiNaBaseCofins: true, outrasDespesasNaBasePis: true, outrasDespesasNaBaseCofins: true };
const regras = ({ icms = {}, ipi = null, fcp = null, cofins = PIS_COFINS } = {}) => ({
	icms: { ...regraIcms.semRegra('0'), regraId: 1, tratamento: '00', cst: '000', aliquota: 18, incidencia: 100, somarFreteBaseIcms: true, ...icms },
	ipi: ipi ? { ...regraIpi.SEM_REGRA, regraId: 2, cst: '50', ...ipi } : { ...regraIpi.SEM_REGRA },
	fcp: fcp ? { ...regraFcp.SEM_REGRA, regraId: 3, ...fcp } : { ...regraFcp.SEM_REGRA },
	cofins,
	cfop: { regraId: 9, cfop: '5102' },
});

describe('item de produto', () => {
	test('venda interna simples: 10 × 100,00; ICMS 180,00; PIS 13,53 e COFINS 62,32 sem o ICMS na base; total 1.000,00', () => {
		const r = calcularItem(ctxDe(), { quantidade: 10, valorUnitario: 100 }, regras());
		expect(r).toMatchObject({ valorProdutos: 1000, liquido: 1000, total: 1000, cfop: { cfop: '5102' } });
		expect(r.icms).toMatchObject({ cst: '000', base: 1000, valor: 180 });
		expect(r.pis).toMatchObject({ base: 820, valor: 13.53 });
		expect(r.cofins).toMatchObject({ base: 820, valor: 62.32 });
		expect(r.difal.aplica).toBe(false);
	});
	test('valor dos produtos arredondado uma vez: 3 × 0,335 = 1,005 → 1,01', () => {
		expect(calcularItem(ctxDe(), { quantidade: 3, valorUnitario: 0.335 }, regras()).valorProdutos).toBe(1.01);
	});
	test('interestadual com IPI na base (consumidor final contribuinte): IPI 100; ICMS 12 % de 1.100 = 132; total 1.100', () => {
		const ctx = ctxDe({ ESTADO: 'MG', CONSUMIDOR_FINAL: 'S', CONTRIB: 'S' });
		const r = calcularItem(ctx, { quantidade: 1, valorUnitario: 1000 }, regras({ icms: { aliquota: 12 }, ipi: { aliquota: 10 } }));
		expect(r.ipi).toMatchObject({ base: 1000, valor: 100 });
		expect(r.icms).toMatchObject({ base: 1100, valor: 132 });
		expect(r.total).toBe(1100);
		// revenda (não consumidor final): IPI fora da base do ICMS → 120,00
		const revenda = calcularItem(ctxDe({ ESTADO: 'MG' }), { quantidade: 1, valorUnitario: 1000 }, regras({ icms: { aliquota: 12 }, ipi: { aliquota: 10 } }));
		expect(revenda.icms).toMatchObject({ base: 1000, valor: 120 });
	});
	test('ST por MVA no item: ICMS 120 e ST 132 (252 − 120), FCP-ST 28 somado ao total: 1.000 + 132 + 28 = 1.160', () => {
		const r = calcularItem(ctxDe({ ESTADO: 'MG' }), { quantidade: 10, valorUnitario: 100 },
			regras({ icms: { aliquota: 12, aliquotaSt: 18, margemSt: 40, aliquotaSubtracao: 12 }, fcp: { aliquota: 2, baseAliquota: 'BASE_ICMSST_DIFAL', somarTotalNota: true } }));
		expect(r.icmsSt).toMatchObject({ base: 1400, valor: 132 });
		expect(r.fcpSt).toMatchObject({ base: 1400, valor: 28 });
		expect(r.total).toBe(1160);
	});
	test('DIFAL e FCP do destino no item (consumidor final não contribuinte em MG): DIFAL 60,00 e FCP 20,00 fora do total', () => {
		const ctx = ctxDe({ ESTADO: 'MG', CONTRIB: 'N', CONSUMIDOR_FINAL: 'S', FIS_JUR: 'F' });
		const r = calcularItem(ctx, { quantidade: 1, valorUnitario: 1000 },
			regras({ icms: { aliquota: 12, calcularDifal: true, aliquotaDifal: 18 }, fcp: { aliquota: 2 } }), { origem: '0' });
		expect(r.difal).toMatchObject({ aplica: true, valor: 60, fcp: { valor: 20 } });
		expect(r.fcp.valor).toBe(0);
		expect(r.total).toBe(1000);
		const zero = calcularItem(ctx, { quantidade: 1, valorUnitario: 1000 },
			regras({ icms: { aliquota: 12, calcularDifal: true, aliquotaDifal: 18 } }), { origem: '0', calculoDifal: 'ZERO' });
		expect(zero.difal).toMatchObject({ aplica: true, base: 1000, aliquotaInterna: 18, valor: 0 });
	});
	test('desconto explícito × implícito no item (1.000 com 100 de desconto, IPI 10 %, ICMS 18 %)', () => {
		const regra = regras({ ipi: { aliquota: 10 } });
		// explícito sem flags: IPI 100 (base 1.000), ICMS 180 (base 1.000), PIS (900 − 180) × 1,65 % = 11,88
		const e = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 1000, desconto: 100 }, regra);
		expect([e.ipi.valor, e.icms.base, e.icms.valor, e.pis.base, e.pis.valor]).toEqual([100, 1000, 180, 720, 11.88]);
		// implícito: IPI 90, ICMS 162 (base 900), PIS (900 − 162) × 1,65 % = 12,18
		const i = calcularItem(ctxDe({}, { TIPO_DESC_TRIBUT: 'I' }), { quantidade: 1, valorUnitario: 1000, desconto: 100 }, regra);
		expect([i.ipi.valor, i.icms.base, i.icms.valor, i.pis.base, i.pis.valor]).toEqual([90, 900, 162, 738, 12.18]);
		// explícito com os flags das regras = implícito no IPI e no ICMS
		const f = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 1000, desconto: 100 },
			regras({ ipi: { aliquota: 10, subtrairDescontoBase: true }, icms: { subtrairDescontoBaseIcms: true } }));
		expect([f.ipi.valor, f.icms.valor]).toEqual([90, 162]);
	});
	test('Simples (CSOSN 101, 2,5 %): crédito 25,00; sem ICMS destacado; PIS sem exclusão de ICMS', () => {
		const ctx = ctxDe({}, { REGIME_TRIBUT: 'S' });
		const r = calcularItem(ctx, { quantidade: 1, valorUnitario: 1000 }, regras({ icms: { tratamento: '101', cst: '0101', aliquota: 2.5 } }));
		expect(r.icms).toMatchObject({ base: 0, valor: 0, creditoSimples: { aliquota: 2.5, valor: 25 } });
		expect(r.pis.base).toBe(1000);
	});
	test('diferimento CST 51 (33,33 %): operação 180,00; ICMS 120,00; diferido 60,00; PIS sem os 120', () => {
		const r = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 1000 }, regras({ icms: { tratamento: '51', diferimento: 33.3333 } }));
		expect(r.icms).toMatchObject({ base: 1000, valorOperacao: 180, valor: 120, valorDiferido: 60 });
		expect(r.pis.base).toBe(880);
	});
	test('desoneração só no item (decisão 7): diferido 60,00 (12 % × 50 %) desonerado, sem DIFAL; total 1.000 − 60 = 940', () => {
		const ctx = ctxDe({ ESTADO: 'MG', CONTRIB: 'N', CONSUMIDOR_FINAL: 'S', FIS_JUR: 'F' });
		const r = calcularItem(ctx, { quantidade: 1, valorUnitario: 1000 },
			regras({ icms: { tratamento: '51', aliquota: 12, diferimento: 50, usarDesoneracao: true, calcularDifal: true, aliquotaDifal: 18 } }));
		expect(r.icms.desoneracao.valor).toBe(60);
		expect(r.difal).toMatchObject({ aplica: false, valor: 0 });
		expect(r.total).toBe(940);
		const semReter = calcularItem(ctx, { quantidade: 1, valorUnitario: 1000 },
			regras({ icms: { tratamento: '51', aliquota: 12, diferimento: 50, usarDesoneracao: true } }), { reterDesoneracao: false });
		expect(semReter.total).toBe(1000);
	});
	test('monofásico (CST 61): 50 L × R$ 1,4700 = 73,50, fora do total', () => {
		const r = calcularItem(ctxDe(), { quantidade: 50, valorUnitario: 6 }, regras({ icms: { tratamento: '61', cst: '061', aliquota: 0, monofasico: { aplica: true, aliquota: 1.47 } } }));
		expect(r.monofasico).toEqual({ quantidadeBase: 50, aliquotaAdRem: 1.47, valor: 73.5 });
		expect(r.icms.valor).toBe(0);
		expect(r.total).toBe(300);
	});
	test('ICMS recolhido entra no total: 1.000 + 5 % = 1.050', () => {
		expect(calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 1000 }, regras({ icms: { recolhimento: 5 } })).total).toBe(1050);
	});
	test('PIS/COFINS somados ao total quando a regra manda', () => {
		const r = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 1000 }, regras({ cofins: { ...PIS_COFINS, somarPisTotalNota: true, somarCofinsTotalNota: true } }));
		expect(r.total).toBe(1000 + 13.53 + 62.32);
	});
	test('sem regra de ICMS: tudo zerado', () => {
		const r = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 1000 }, { icms: regraIcms.semRegra('0'), cofins: regraCofins.semRegra() });
		expect(r.icms).toMatchObject({ base: 0, valor: 0, regraId: 0 });
		expect(r.total).toBe(1000);
	});
});

describe('totais da nota', () => {
	test('soma dos itens e total: produtos − desconto + frete + IPI + ST + FCP-ST + recolhido − desonerado', () => {
		const ctx = ctxDe({ ESTADO: 'MG' });
		const a = calcularItem(ctx, { quantidade: 1, valorUnitario: 1000, desconto: 50, frete: 30 }, regras({ icms: { aliquota: 12 }, ipi: { aliquota: 10 } }));
		const b = calcularItem(ctx, { quantidade: 2, valorUnitario: 250, frete: 20 },
			regras({ icms: { aliquota: 12, aliquotaSt: 18, margemSt: 40, aliquotaSubtracao: 12 }, fcp: { aliquota: 2, baseAliquota: 'BASE_ICMSST_DIFAL', somarTotalNota: true } }));
		const c = calcularItem(ctx, { quantidade: 1, valorUnitario: 200 }, regras({ icms: { tratamento: '51', aliquota: 12, diferimento: 100, usarDesoneracao: true } }));
		// a: IPI 100 (1.000 × 10 %, desconto explícito sem flag); ICMS (1000 + 30) × 12 % = 123,60
		expect([a.ipi.valor, a.icms.valor]).toEqual([100, 123.6]);
		// b: B0 = 500 + 20 = 520; MVA 208; base 728 × 18 % = 131,04 − ICMS (520 × 12 % = 62,40) = 68,64; FCP-ST 14,56
		expect([b.icmsSt.base, b.icmsSt.valor, b.fcpSt.valor]).toEqual([728, 68.64, 14.56]);
		// c: diferimento total, desonerado 24,00 (200 × 12 %)
		expect(c.icms.desoneracao.valor).toBe(24);
		const t = calcularTotais([a, b, c]);
		expect(t).toMatchObject({ produtos: 1700, desconto: 50, frete: 50, ipi: 100, icms: 186, icmsSt: 68.64, fcpStSomadoTotal: 14.56, icmsDesonerado: 24 });
		expect(t.baseIcms).toBe(1030 + 520 + 200);
		// 1700 − 50 + 50 + 100 + 68,64 + 14,56 − 24 = 1.859,20
		expect(t.totalNota).toBe(1859.2);
		expect(calcularTotais([a, b, c], { reterDesoneracao: false }).totalNota).toBe(1883.2);
		// soma dos totais dos itens = total da nota
		expect(+(a.total + b.total + c.total).toFixed(2)).toBe(t.totalNota);
	});
	test('crédito do Simples por alíquota com a frase do desktop', () => {
		const ctx = ctxDe({}, { REGIME_TRIBUT: 'S' });
		const it = (aliq, v) => calcularItem(ctx, { quantidade: 1, valorUnitario: v }, regras({ icms: { tratamento: '101', aliquota: aliq } }));
		const t = calcularTotais([it(2.5, 1000), it(2.5, 200), it(3.1, 100)]);
		expect(t.creditoSimples).toBe(33.1);
		expect(t.creditosSimples.map((c) => [c.aliquota, c.valor])).toEqual([[2.5, 30], [3.1, 3.1]]);
		expect(t.creditosSimples[0].texto).toBe('PERMITE O CRÉDITO DE ICMS NO VALOR DE R$ 30,00 COM A ALÍQUOTA DE 2,50 %');
	});
});

describe('calcularProdutos (banco simulado)', () => {
	beforeEach(() => {
		banco.consultar.mockReset();
		banco.primeira.mockReset();
		banco.consultar.mockImplementation(async (sql) => {
			if (/FROM teste_publico\.cad_prod/.test(sql)) {
				return [
					{ CODIGO: 100, GRUPO: 1, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 5, TIPO: 0, ORIGEM: '0', CEST: '', PPB: '' },
					{ CODIGO: 200, GRUPO: 1, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 5, TIPO: 0, ORIGEM: '1', CEST: '', PPB: '' },
				];
			}
			return [];
		});
		banco.primeira.mockResolvedValue(null);
	});
	const parametros = { calculoDifal: 'REGRA', vendaEstadualPresencial: false };

	test('rateia desconto e frete do cabeçalho, calcula os itens e totaliza', async () => {
		const mapa = new Map([[100, regras()], [200, regras({ icms: { aliquota: 12 } })]]);
		const r = await calcularProdutos(ctxDe(), [
			{ produto: 100, quantidade: 1, valorUnitario: 100 },
			{ produto: 100, quantidade: 1, valorUnitario: 100 },
			{ produto: 200, quantidade: 1, valorUnitario: 100 },
		], { parametros, regras: mapa, cabecalho: { desconto: 10, frete: 10 } });
		expect(r.avisos).toEqual([]);
		expect(r.itens.map((i) => i.desconto)).toEqual([3.33, 3.33, 3.34]);
		expect(r.itens.map((i) => i.frete)).toEqual([3.33, 3.33, 3.34]);
		// item 1: (100 + 3,33) × 18 % = 18,60 (explícito sem o flag: desconto fica na base)
		expect(r.itens[0].icms).toMatchObject({ base: 103.33, valor: 18.6 });
		expect(r.totais).toMatchObject({ produtos: 300, desconto: 10, frete: 10, totalNota: 300 });
		// sem consultas de regra: vieram no mapa
		expect(banco.consultar).toHaveBeenCalledTimes(1);
	});
	test('sem regra de ICMS: aviso da decisão 1 e ICMS zerado; produto inexistente avisa', async () => {
		const mapa = new Map([[100, { ...regras(), icms: regraIcms.semRegra('0') }]]);
		const r = await calcularProdutos(ctxDe(), [{ produto: 100, quantidade: 2, valorUnitario: 50 }, { produto: 999, quantidade: 1, valorUnitario: 10 }],
			{ parametros, regras: mapa });
		expect(r.avisos).toEqual(['Sem regra de ICMS para a transação 18', 'Produto 999 não encontrado: item 2 sem impostos']);
		expect(r.itens[0].icms.valor).toBe(0);
		expect(r.totais.totalNota).toBe(110);
	});
	test('desoneração informada no cabeçalho é rateada entre os itens CST 40 que a usam', async () => {
		const deson = regras({ icms: { tratamento: '40', aliquota: 0, usarDesoneracao: true } });
		const mapa = new Map([[100, deson], [200, regras()]]);
		const r = await calcularProdutos(ctxDe(), [
			{ produto: 100, quantidade: 1, valorUnitario: 300 },
			{ produto: 200, quantidade: 1, valorUnitario: 500 },
			{ produto: 100, quantidade: 1, valorUnitario: 100 },
		], { parametros, regras: mapa, cabecalho: { valorDesoneracao: 40 } });
		// 40 × 300/400 = 30; sobra 10 no último item desonerado; o item tributado não recebe
		expect(r.itens.map((i) => i.icms.desoneracao.valor)).toEqual([30, 0, 10]);
		expect(r.totais.icmsDesonerado).toBe(40);
		expect(r.totais.totalNota).toBe(860);
	});
	test('lê os parâmetros do banco quando não informados (CALCULO_DIFAL_INTERESTADUAL = ZERO)', async () => {
		banco.primeira.mockImplementation(async (sql) => {
			if (/CALCULO_DIFAL_INTERESTADUAL/.test(sql)) return { CALCULO_DIFAL_INTERESTADUAL: 'ZERO' };
			if (/param_nfe/.test(sql)) return { VENDA_ESTADUAL_OP_PRESENCIAL: 'N' };
			return null;
		});
		const ctx = ctxDe({ ESTADO: 'MG', CONTRIB: 'N', CONSUMIDOR_FINAL: 'S', FIS_JUR: 'F' });
		const mapa = new Map([[200, regras({ icms: { aliquota: 4, calcularDifal: true, aliquotaDifal: 18 } })]]);
		const r = await calcularProdutos(ctx, [{ produto: 200, quantidade: 1, valorUnitario: 1000 }], { regras: mapa });
		// origem 1 → interestadual 4 %; modo ZERO: base e alíquotas, valor 0
		expect(r.itens[0].difal).toMatchObject({ aplica: true, base: 1000, aliquotaInterna: 18, aliquotaInterestadual: 4, valor: 0 });
		expect(r.totais.difal).toBe(0);
	});
	test('transação que não calcula tributos: aviso e itens sem impostos', async () => {
		const ctx = { ...ctxDe(), transacao: { ...ctxDe().transacao, calculaTributos: false } };
		const r = await calcularProdutos(ctx, [{ produto: 100, quantidade: 1, valorUnitario: 10 }], { parametros });
		expect(r.avisos).toEqual(['A transação 18 não calcula tributos']);
		expect(r.itens[0].icms.valor).toBe(0);
	});
});
