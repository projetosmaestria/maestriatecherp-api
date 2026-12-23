/*
 * Nota de saída manual, etapa dos produtos e parcelas (23/12/2026), sem banco: impostos digitados por grupo (só o grupo
 * digitado troca; o resto continua pela regra), histórico das parcelas e os dados do item para a tela (tributos e DIFAL).
 * Rodar: npx jest test/vendas/nota_saida_produtos
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), define: jest.fn(() => ({})) }));

const { gruposDigitados, regrasComGrupos } = require('../../services/fiscal/tributacao/digitados');
const { calcularItem } = require('../../services/fiscal/tributacao/calculo/item');
const regras = require('../../services/vendas/nota_saida/regras');
const regraIcms = require('../../services/fiscal/tributacao/regras/icms');

const regra = () => ({
	icms: { ...regraIcms.semRegra('0'), regraId: 9, origem: '0', tratamento: '00', cst: '000', aliquota: 12, incidencia: 100, calcularDifal: true, aliquotaDifal: 18, incidenciaDifal: 100, baseDifal: 'UNICA' },
	ipi: { regraId: 4, cst: '50', tipoTributacao: 'A', aliquota: 5 },
	fcp: { regraId: 0, aliquota: 0 },
	cofins: { regraId: 7, cstPis: '01', aliquotaPis: 1.65, cstCofins: '01', aliquotaCofins: 7.6 },
	ibscbs: {},
});
const ctx = { empresa: {}, origem: { uf: 'PR' }, destino: { uf: 'SP', contribuinte: 'N' }, consumidorFinal: 'S', transacao: { entSai: 'S', tipo: 'V' } };
const calc = (r) => calcularItem(ctx, { quantidade: 1, valorUnitario: 1000 }, r, { origem: r.icms.origem });
const aplicar = (grupos) => regrasComGrupos(regra(), gruposDigitados({ grupos }).grupos);

describe('impostos digitados por grupo', () => {
	test('IPI digitado: troca só o IPI; ICMS, DIFAL e PIS/COFINS continuam pela regra', () => {
		const r = aplicar({ ipi: { cst: '50', aliquota: 10, tipo: 'A' } });
		expect(r.ipi).toMatchObject({ regraId: 0, aliquota: 10 });
		expect(r.icms.regraId).toBe(9);
		expect(r.cofins).toEqual(regra().cofins);
		const [antes, depois] = [calc(regra()), calc(r)];
		expect(antes.ipi.valor).toBe(50);
		expect(depois.ipi.valor).toBe(100);
		expect(depois.icms.aliquota).toBe(12);
		expect(depois.difal.aplica).toBe(true);
		expect(depois.difal.aliquotaInterna).toBe(18);
	});
	test('origem importada: muda o CST e a alíquota interestadual do DIFAL para 4%', () => {
		const r = aplicar({ origem: '1' });
		expect(r.icms).toMatchObject({ regraId: 0, origem: '1', tratamento: '00', cst: '100', aliquota: 12 });
		expect(calc(r).difal.aliquotaInterestadual).toBe(4);
	});
	test('ICMS digitado mantém a origem, o DIFAL e o diferimento da regra; outro CST tira a desoneração', () => {
		const base = regra();
		base.icms.usarDesoneracao = true;
		const r = regrasComGrupos(base, gruposDigitados({ grupos: { icms: { cst: '20', aliquota: 7, incidencia: 50 } } }).grupos);
		expect(r.icms).toMatchObject({ cst: '020', aliquota: 7, incidencia: 50, calcularDifal: true, usarDesoneracao: false });
	});
	test('sem grupos, a regra volta como estava; base do ICMS vazia vale 100', () => {
		const r = regra();
		expect(regrasComGrupos(r, null)).toBe(r);
		expect(gruposDigitados({ grupos: { icms: { cst: '102' } } }).grupos.icms.incidencia).toBe(100);
	});
	test('só a origem num item sem regra de ICMS não inventa um CST pela metade', () => {
		const r = { ...regra(), icms: regraIcms.semRegra('0') };
		expect(regrasComGrupos(r, { origem: '1' }).icms).toEqual(r.icms);
	});
	test('valores inválidos: devolve os problemas e nada é aplicado', () => {
		const x = gruposDigitados({ grupos: { origem: '9', icms: { cst: '0', aliquota: 120 }, ipi: { cst: '5' }, pis_cofins: 'x' } }, 'Item 1');
		expect(x.grupos).toBeNull();
		expect(x.erros).toHaveLength(5);
	});
});

describe('histórico das parcelas', () => {
	test('o da parcela prevalece sobre o de todas; chaves estranhas e vazias ficam de fora; até 500 caracteres', () => {
		const h = regras.lerHistoricos({ todas: 'Venda de balcão', 2: ' Segunda ', 3: ' ', abc: 'x', 0: 'x' });
		expect(h).toEqual({ todas: 'Venda de balcão', 2: 'Segunda' });
		expect([1, 2, 3].map((p) => regras.historicoDaParcela(h, p))).toEqual(['Venda de balcão', 'Segunda', 'Venda de balcão']);
		expect(regras.lerHistoricos({ todas: 'a'.repeat(900) }).todas).toHaveLength(500);
		// Coluna latin1: travessão e aspas curvas viram o sinal simples (antes gravava um caractere de controle)
		expect(regras.lerHistoricos({ 1: 'Venda – “balcão”' })['1']).toBe('Venda - "balcão"');
		expect(regras.historicoDaParcela(regras.lerHistoricos(undefined), 1)).toBe('');
	});
});

describe('dados do item para a tela', () => {
	const { tributosDoItem, difalDaTela } = require('../../services/vendas/nota_saida/previa');
	test('tributos valendo no formato dos grupos e a conta do DIFAL', () => {
		const r = regra();
		const it = { ...calc(r), regras: r };
		expect(tributosDoItem(it)).toMatchObject({ origem: '0', icms: { cst: '00', aliquota: 12, incidencia: 100 }, ipi: { cst: '50', aliquota: 5, tipo: 'A' }, pis_cofins: { cst_pis: '01', aliquota_cofins: 7.6 } });
		const d = difalDaTela(it);
		expect(d).toMatchObject({ tipo_base: 'UNICA', aliquota_interna: 18, aliquota_interestadual: 12 });
		expect(d.valor).toBeCloseTo(d.base * 0.06, 2);
	});
	test('sem DIFAL ou sem cálculo: null', () => {
		expect(difalDaTela({ difal: { aplica: false } })).toBeNull();
		expect(tributosDoItem(undefined)).toBeNull();
	});
});
