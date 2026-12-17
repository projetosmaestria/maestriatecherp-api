/*
 * IBS e CBS na base do ICMS e do ICMS-ST a partir de 01/01/2027 (chamado 52439; Consulta 48/2026 da SEFA-PR):
 * calculo/item.js (opcoes.ibsCbsNaBaseIcms, conta circular ICMS ↔ IBS/CBS), calculo/icms.js, calculo/st.js e a decisão
 * em produtos.js (parametros_web.ibscbs_base_icms_ufs + data de emissão ou da nota de origem). Rodar: npx jest test/fiscal
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => 'teste_publico', PRI: () => 'teste_principal', FIN: () => 'teste_financeiro',
	consultar: jest.fn(), primeira: jest.fn(),
}));

const { calcularItem } = require('../../services/fiscal/tributacao/calculo/item');
const { calcularProdutos, ibsCbsNaBaseIcms, dataIso } = require('../../services/fiscal/tributacao/produtos');
const dev = require('../../services/fiscal/tributacao/calculo/devolucao');
const regraIcms = require('../../services/fiscal/tributacao/regras/icms');
const regraIpi = require('../../services/fiscal/tributacao/regras/ipi');
const regraFcp = require('../../services/fiscal/tributacao/regras/fcp');
const regraCofins = require('../../services/fiscal/tributacao/regras/cofins');
const { SEM_REGRA } = require('../../services/fiscal/tributacao/regras/ibscbs');
const { montarCabecalho } = require('../../services/fiscal/tributacao/contexto');
const { arred } = require('../../services/fiscal/tributacao/numero');

const EMPRESA = { FILIAL: 1, ESTADO: 'PR', SUFRAMA: '', ATIV_EMPR: 'I', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 4106902, INDICADOR_PRESENCA: 0, FRETE: 'C', TIPO_DESC_TRIBUT: 'E' };
const TRANSACAO = { ID: 1, CODIGO: 18, TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N' };
const cliente = (campos = {}) => ({ CODIGO: 10, ESTADO: 'PR', SUFRAMA: '', ATIV_EMPR: 'R', REGIME_TRIBUT: 'N', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 4106902, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: -1, FRETE: 'C', ...campos });
const ctxDe = (cli = {}, emp = {}) => montarCabecalho({ empresa: { ...EMPRESA, ...emp }, parceiro: cliente(cli), tipoParceiro: 'C', transacao: TRANSACAO });

// 2027: IBS 0,05 % + 0,05 % e CBS 8,8 % (alíquotas de teste)
const IBSCBS = {
	...SEM_REGRA, regraId: 7, situacaoTributaria: '000', regimeTributacao: 'TRIBUTACAO_PADRAO', classificacaoTributariaId: 1,
	classificacaoTributariaCodigo: '000001', aliquotaIbsEstadual: 0.05, aliquotaIbsMunicipal: 0.05, aliquotaCbs: 8.8,
};
const regras = ({ icms = {}, ibscbs = IBSCBS } = {}) => ({
	icms: { ...regraIcms.semRegra('0'), regraId: 1, tratamento: '00', cst: '000', aliquota: 18, incidencia: 100, somarFreteBaseIcms: true, ...icms },
	ipi: { ...regraIpi.SEM_REGRA },
	fcp: { ...regraFcp.SEM_REGRA },
	cofins: regraCofins.semRegra(),
	cfop: { regraId: 9, cfop: '5102' },
	ibscbs,
});
const somaIbsCbs = (r) => arred(r.ibscbs.ibsEstadual.valor + r.ibscbs.ibsMunicipal.valor + r.ibscbs.cbs.valor);

describe('item com o IBS/CBS na base do ICMS', () => {
	test('sem a opção: como antes (ICMS 180,00 sobre 1.000; IBS/CBS sobre 820)', () => {
		const r = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 1000 }, regras());
		expect(r.icms).toMatchObject({ base: 1000, valor: 180 });
		expect(r.icms.ibsCbsNaBase).toBeUndefined();
		expect(r.ibscbs).toMatchObject({ base: 820, cbs: { valor: 72.16 }, ibsEstadual: { valor: 0.41 } });
	});
	test('com a opção: ICMS 18 % sobre 1.071,82 = 192,93; IBS/CBS sobre 1.000 − 192,93 = 807,07 (71,82 = 0,40 + 0,40 + 71,02)', () => {
		// Fórmula fechada: ICMS = 0,18 × (1.000 + 0,089 × 1.000) ÷ (1 + 0,18 × 0,089) = 192,93
		const r = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 1000 }, regras(), { ibsCbsNaBaseIcms: true });
		expect(r.icms).toMatchObject({ base: 1071.82, valor: 192.93, ibsCbsNaBase: 71.82 });
		expect(r.ibscbs).toMatchObject({ base: 807.07, ibsEstadual: { valor: 0.4 }, ibsMunicipal: { valor: 0.4 }, cbs: { valor: 71.02 } });
		expect(r.ibscbs.avisos).toEqual([]);
		// o IBS/CBS não entra no total do item (continua fora, decisão 5)
		expect(r.total).toBe(1000);
	});
	test('fecha nos dois sentidos em vários valores, alíquotas e com redução de base', () => {
		for (const v of [0.01, 1, 9.99, 123.45, 1000, 98765.43]) {
			for (const icms of [{ aliquota: 7 }, { aliquota: 12 }, { aliquota: 19.5 }, { tratamento: '20', aliquota: 19.5, incidencia: 61.11 }]) {
				const r = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: v }, regras({ icms }), { ibsCbsNaBaseIcms: true });
				const soma = somaIbsCbs(r);
				expect(r.ibscbs.avisos).toEqual([]);
				expect(r.ibscbs.base).toBe(arred(v - r.icms.valor));
				if (r.icms.valor > 0) {
					expect(r.icms.ibsCbsNaBase || 0).toBe(soma);
					expect(r.icms.base).toBe(arred(((v + soma) * (icms.incidencia || 100)) / 100));
				}
			}
		}
	});
	test('sem regra de IBS/CBS: nada muda', () => {
		const r = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 1000 }, regras({ ibscbs: { ...SEM_REGRA } }), { ibsCbsNaBaseIcms: true });
		expect(r.icms).toMatchObject({ base: 1000, valor: 180 });
	});
	test('ST por MVA: o IBS/CBS entra antes da margem; a dedução é o ICMS próprio já com o IBS/CBS', () => {
		const icms = { aliquota: 12, aliquotaSt: 18, margemSt: 40 };
		const r = calcularItem(ctxDe({ ESTADO: 'SC' }), { quantidade: 10, valorUnitario: 100 }, regras({ icms }), { ibsCbsNaBaseIcms: true });
		const soma = somaIbsCbs(r);
		expect(r.icms.base).toBe(arred(1000 + soma));
		expect(r.icmsSt.base).toBe(arred((1000 + soma) * 1.4));
		expect(r.icmsSt.valor).toBe(arred(arred(r.icmsSt.base * 0.18) - r.icms.valor));
		const sem = calcularItem(ctxDe({ ESTADO: 'SC' }), { quantidade: 10, valorUnitario: 100 }, regras({ icms }));
		expect(sem.icmsSt).toMatchObject({ base: 1400, valor: 132 });
		expect(r.icmsSt.valor).toBeGreaterThan(132);
	});
	test('ST por pauta: a base da ST não recebe o IBS/CBS (o ICMS próprio recebe)', () => {
		const icms = { aliquota: 12, aliquotaSt: 18, pautaSt: 150 };
		const r = calcularItem(ctxDe({ ESTADO: 'SC' }), { quantidade: 10, valorUnitario: 100 }, regras({ icms }), { ibsCbsNaBaseIcms: true });
		expect(r.icmsSt.base).toBe(1500);
		expect(r.icms.base).toBeGreaterThan(1000);
		expect(r.icmsSt.valor).toBe(arred(270 - r.icms.valor));
	});
	test('ICMS a subtrair (presumido) com o IBS/CBS na base, como o ICMS próprio', () => {
		const icms = { aliquota: 12, aliquotaSt: 18, margemSt: 40, aliquotaSubtracao: 12, incidenciaSubtracao: 100 };
		const r = calcularItem(ctxDe({ ESTADO: 'SC' }), { quantidade: 10, valorUnitario: 100 }, regras({ icms }), { ibsCbsNaBaseIcms: true });
		expect(r.icmsSubtracao.base).toBe(r.icms.base);
		expect(r.icmsSubtracao.valor).toBe(r.icms.valor);
	});
	test('DIFAL acompanha a base do ICMS', () => {
		const ctx = ctxDe({ ESTADO: 'MG', CONTRIB: 'N', CONSUMIDOR_FINAL: 'S', FIS_JUR: 'F' });
		const icms = { aliquota: 12, calcularDifal: true, aliquotaDifal: 18 };
		const r = calcularItem(ctx, { quantidade: 1, valorUnitario: 1000 }, regras({ icms }), { origem: '0', ibsCbsNaBaseIcms: true });
		expect(r.difal.base).toBe(r.icms.base);
		expect(r.difal.base).toBeGreaterThan(1000);
	});
	test('Simples (CSOSN 101): sem ICMS destacado, o IBS/CBS sai sobre o valor cheio e entra só na base do crédito', () => {
		const r = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 1000 }, regras({ icms: { tratamento: '101', cst: '0101', aliquota: 2.5 } }), { ibsCbsNaBaseIcms: true });
		expect(r.icms.valor).toBe(0);
		expect(r.ibscbs.base).toBe(1000);
		// crédito do Simples: 2,5 % de (1.000 + 89,00)
		expect(r.icms.creditoSimples.valor).toBe(arred(0.025 * (1000 + somaIbsCbs(r))));
	});
});

describe('quando o IBS/CBS entra na base (produtos.js)', () => {
	const ctx = { empresa: { uf: 'PR' } };
	test('UF do parâmetro e emissão a partir de 01/01/2027', () => {
		expect(ibsCbsNaBaseIcms(ctx, ['PR'], '2026-12-31')).toBe(false);
		expect(ibsCbsNaBaseIcms(ctx, ['PR'], '2027-01-01')).toBe(true);
		expect(ibsCbsNaBaseIcms(ctx, ['PR'], '2027-01-01 08:30:00')).toBe(true);
		expect(ibsCbsNaBaseIcms(ctx, ['PR'], new Date(2027, 0, 1))).toBe(true);
		expect(ibsCbsNaBaseIcms(ctx, ['SC'], '2027-03-01')).toBe(false);
		expect(ibsCbsNaBaseIcms(ctx, [], '2027-03-01')).toBe(false);
		expect(ibsCbsNaBaseIcms({ empresa: { uf: 'SC' } }, ['PR', 'SC'], '2027-03-01')).toBe(true);
	});
	test('sem data: a de hoje', () => {
		const hoje = dataIso(new Date());
		expect(ibsCbsNaBaseIcms(ctx, ['PR'], null)).toBe(hoje >= '2027-01-01');
	});
	test('data em dd/mm/aaaa', () => {
		expect(dataIso('15/01/2027')).toBe('2027-01-15');
		expect(dataIso('')).toBe('');
	});
	test('a nota de origem da devolução leva a data de emissão', () => {
		expect(dev.normalizarOrigem({ CHAVE_MVTO: 5, ITEM: 1, NOTA_DATA_EMISSAO: '2026-12-20' }).dataEmissao).toBe('2026-12-20');
		expect(dev.normalizarOrigem({ CHAVE_MVTO: 5, ITEM: 1 }).dataEmissao).toBeNull();
	});
});

describe('calcularProdutos com o parâmetro', () => {
	const banco = require('../../services/fiscal/tributacao/banco');
	beforeEach(() => {
		banco.consultar.mockReset();
		banco.primeira.mockReset();
		banco.consultar.mockImplementation(async (sql) => (/FROM teste_publico\.cad_prod/.test(sql)
			? [{ CODIGO: 200, GRUPO: 1, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 5, TIPO: 0, ORIGEM: '0', CEST: '', PPB: '' }]
			: []));
		banco.primeira.mockResolvedValue(null);
	});
	const mapa = new Map([[200, regras()]]);
	const itens = [{ produto: 200, quantidade: 1, valorUnitario: 1000 }];
	const base = { calculoDifal: 'REGRA', vendaEstadualPresencial: false, ufsFcpDivisorDifal: [], tipoDescontoTributos: 'E' };
	test('PR no parâmetro: 2026 sem, 2027 com', async () => {
		const parametros = { ...base, ufsIbsCbsBaseIcms: ['PR'] };
		const a = await calcularProdutos(ctxDe(), itens, { parametros, regras: mapa, data: '2026-12-31' });
		expect(a.itens[0].icms).toMatchObject({ base: 1000, valor: 180 });
		const b = await calcularProdutos(ctxDe(), itens, { parametros, regras: mapa, data: '2027-01-02' });
		expect(b.itens[0].icms).toMatchObject({ base: 1071.82, valor: 192.93 });
		expect(b.totais).toMatchObject({ baseIcms: 1071.82, icms: 192.93 });
	});
	test('parâmetro lido de parametros_web (chave ibscbs_base_icms_ufs)', async () => {
		banco.primeira.mockImplementation(async (sql, p) => (p && p.chave === 'ibscbs_base_icms_ufs' ? { VALOR: 'pr, SC' } : null));
		const { ufsIbsCbsBaseIcms, ...semUfs } = { ...base, ufsIbsCbsBaseIcms: null };
		const r = await calcularProdutos(ctxDe(), itens, { parametros: semUfs, regras: mapa, data: '2027-01-02' });
		expect(r.itens[0].icms).toMatchObject({ base: 1071.82, valor: 192.93 });
		expect(ufsIbsCbsBaseIcms).toBeNull();
	});
	test('parâmetro em branco: 2027 sem', async () => {
		const parametros = { ...base, ufsIbsCbsBaseIcms: [] };
		const r = await calcularProdutos(ctxDe(), itens, { parametros, regras: mapa, data: '2027-01-02' });
		expect(r.itens[0].icms).toMatchObject({ base: 1000, valor: 180 });
	});
});
