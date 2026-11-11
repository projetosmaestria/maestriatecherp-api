/*
 * Cálculo puro dos impostos de produto (services/fiscal/tributacao/calculo): rateio, desconto implícito × explícito,
 * II/IPI, ICMS, ST (MVA, redução, base dupla, CTM), FCP, DIFAL e PIS/COFINS. Sem banco; contas conferidas à mão
 * (cada teste traz a conta no comentário). Rodar: npx jest test/fiscal
 */
const rateio = require('../../services/fiscal/tributacao/calculo/rateio');
const desconto = require('../../services/fiscal/tributacao/calculo/desconto');
const ipi = require('../../services/fiscal/tributacao/calculo/ipi');
const icms = require('../../services/fiscal/tributacao/calculo/icms');
const st = require('../../services/fiscal/tributacao/calculo/st');
const fcp = require('../../services/fiscal/tributacao/calculo/fcp');
const difal = require('../../services/fiscal/tributacao/calculo/difal');
const pisCofins = require('../../services/fiscal/tributacao/calculo/pis_cofins');
const regraIcms = require('../../services/fiscal/tributacao/regras/icms');
const { montarCabecalho } = require('../../services/fiscal/tributacao/contexto');

const EMPRESA = { FILIAL: 1, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'I', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 3550308, INDICADOR_PRESENCA: 0, FRETE: 'C', TIPO_DESC_TRIBUT: 'E' };
const TRANSACAO = { ID: 1, CODIGO: 18, TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N' };
const cliente = (campos = {}) => ({ CODIGO: 10, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'R', REGIME_TRIBUT: 'N', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 3550308, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: -1, FRETE: 'C', ...campos });
const ctxDe = (cli = {}, emp = {}, extra = {}) => montarCabecalho({ empresa: { ...EMPRESA, ...emp }, parceiro: cliente(cli), tipoParceiro: 'C', transacao: TRANSACAO, ...extra });
const rIcms = (campos = {}) => ({ ...regraIcms.semRegra('0'), regraId: 1, tratamento: '00', cst: '000', aliquota: 18, incidencia: 100, somarFreteBaseIcms: true, ...campos });

describe('rateio do cabeçalho', () => {
	test('desconto truncado, sobra no último item: 10,00 em três itens de 100,00 → 3,33 + 3,33 + 3,34', () => {
		expect(rateio.ratearDesconto([100, 100, 100], 10)).toEqual([3.33, 3.33, 3.34]);
	});
	test('desconto trunca e despesa arredonda: 1,00 sobre [2,00; 1,00] → 0,66/0,34 × 0,67/0,33', () => {
		// 1,00 × 2 ÷ 3 = 0,6666…: truncado 0,66 (sobra 0,34); arredondado 0,67 (sobra 0,33)
		expect(rateio.ratearDesconto([2, 1], 1)).toEqual([0.66, 0.34]);
		expect(rateio.ratearDespesa([2, 1], 1)).toEqual([0.67, 0.33]);
	});
	test('frete 10,00 pelos líquidos 96,67/96,67/96,66 → 3,33 + 3,33 + 3,34; soma sempre igual ao cabeçalho', () => {
		const partes = rateio.ratearDespesa([96.67, 96.67, 96.66], 10);
		expect(partes).toEqual([3.33, 3.33, 3.34]);
		expect(partes.reduce((s, v) => s + v, 0)).toBeCloseTo(10, 10);
	});
	test('a sobra vai para o último item com valor > 0 (D-03/D-04) e sem base tudo vai para o último', () => {
		expect(rateio.ratearDesconto([100, 50, 0], 15)).toEqual([10, 5, 0]);
		expect(rateio.ratearDespesa([0, 0], 7)).toEqual([0, 7]);
		expect(rateio.ratearDespesa([10, 20], 0)).toEqual([0, 0]);
	});
});

describe('desconto implícito × explícito (decisão 2)', () => {
	const p = { valor: 1000, desconto: 100 };
	test('implícito tira o desconto de todos os impostos', () => {
		for (const imp of ['II', 'IPI', 'ICMS', 'ST', 'PIS_COFINS']) expect(desconto.valorNaBase(imp, { ...p, tipoDesconto: 'I' })).toBe(900);
	});
	test('explícito: II cheio; IPI e ICMS só com o flag da regra; ST e PIS/COFINS sempre sem o desconto', () => {
		const e = { ...p, tipoDesconto: 'E' };
		expect(desconto.valorNaBase('II', e)).toBe(1000);
		expect(desconto.valorNaBase('IPI', e)).toBe(1000);
		expect(desconto.valorNaBase('IPI', { ...e, subtrairDescontoIpi: true })).toBe(900);
		expect(desconto.valorNaBase('ICMS', e)).toBe(1000);
		expect(desconto.valorNaBase('ICMS', { ...e, subtrairDescontoIcms: true })).toBe(900);
		expect(desconto.valorNaBase('ST', e)).toBe(900);
		expect(desconto.valorNaBase('PIS_COFINS', e)).toBe(900);
	});
});

describe('II e IPI', () => {
	test('II por dentro do total: 1.100,00 com TEC 10 → II 100,00 e base 1.000,00 (1100 × 10 ÷ 110)', () => {
		const r = ipi.calcularII({ importacao: true, valor: 1100, desconto: 0, tipoDesconto: 'E', regraIpi: { tec: 10, iiIncideTotalProdutos: true } });
		expect(r).toMatchObject({ base: 1000, valor: 100, paraBaseIpi: 0 });
	});
	test('II fora do total entra na base do IPI: 1.000 × 10 % = 100; IPI 10 % sobre 1.100 = 110', () => {
		const ii = ipi.calcularII({ importacao: true, valor: 1000, desconto: 0, tipoDesconto: 'E', regraIpi: { tec: 10, iiIncideTotalProdutos: false } });
		expect(ii).toMatchObject({ base: 1000, valor: 100, paraBaseIpi: 100 });
		const r = ipi.calcularIPI({ valor: 1000, desconto: 0, tipoDesconto: 'E', quantidade: 1, iiParaBase: ii.paraBaseIpi, regraIpi: { cst: '00', aliquota: 10 } });
		expect(r).toMatchObject({ base: 1100, valor: 110 });
	});
	test('sem importação não há II', () => {
		expect(ipi.calcularII({ importacao: false, valor: 1000, regraIpi: { tec: 10 } }).valor).toBe(0);
	});
	test('IPI com frete por dentro e desconto pelo flag; sem CST não há IPI', () => {
		// (1000 − 100) + 50 de frete = 950 × 10 % = 95,00
		const r = ipi.calcularIPI({ valor: 1000, desconto: 100, tipoDesconto: 'E', frete: 50, regraIpi: { cst: '50', aliquota: 10, fretePorDentro: true, subtrairDescontoBase: true } });
		expect(r).toMatchObject({ base: 950, valor: 95 });
		expect(ipi.calcularIPI({ valor: 1000, regraIpi: { cst: '', aliquota: 10 } }).valor).toBe(0);
	});
	test('IPI por unidade: base é a quantidade (defeito 16): 12,5 un × R$ 0,80 = 10,00', () => {
		const r = ipi.calcularIPI({ valor: 1000, desconto: 100, tipoDesconto: 'E', quantidade: 12.5, regraIpi: { cst: '50', tipoTributacao: 'V', aliquota: 0.8, subtrairDescontoBase: true } });
		expect(r).toMatchObject({ base: 12.5, valor: 10 });
	});
	test('IPI na base do ICMS: regime normal com consumidor final; OS 691 na importação; Simples sem', () => {
		const cf = ctxDe({ CONSUMIDOR_FINAL: 'S' });
		expect(ipi.ipiNaBaseIcms({ valorIpi: 100, ctx: cf })).toBe(100);
		expect(ipi.ipiNaBaseIcms({ valorIpi: 100, ctx: ctxDe() })).toBe(0);
		expect(ipi.ipiNaBaseIcms({ valorIpi: 100, ctx: { ...ctxDe(), importacao: true } })).toBe(100);
		const simples = ctxDe({ CONSUMIDOR_FINAL: 'S' }, { REGIME_TRIBUT: 'S' });
		expect(ipi.ipiNaBaseIcms({ valorIpi: 100, ctx: simples, csosn: '101' })).toBe(0);
		expect(ipi.ipiNaBaseIcms({ valorIpi: 100, ctx: simples, csosn: '900' })).toBe(100);
	});
});

describe('ICMS próprio', () => {
	const ctx = ctxDe();
	test('venda interna simples: 1.000,00 × 18 % = 180,00', () => {
		const r = icms.calcularICMS({ ctx, valor: 1000, desconto: 0, regraIcms: rIcms() });
		expect(r).toMatchObject({ base: 1000, aliquota: 18, valorOperacao: 180, valor: 180, valorDiferido: 0, reducao: 0 });
	});
	test('redução de base (CST 20, incidência 61,11): base 611,10, ICMS 110,00 e pRedBC 38,89', () => {
		const r = icms.calcularICMS({ ctx, valor: 1000, desconto: 0, regraIcms: rIcms({ tratamento: '20', incidencia: 61.11 }) });
		expect(r).toMatchObject({ base: 611.1, valor: 110, reducao: 38.89 });
	});
	test('frete e outras despesas: frete pela regra, outras só com o flag da nota', () => {
		// 1000 + 50 frete + 30 outras = 1080 × 18 % = 194,40
		const r = icms.calcularICMS({ ctx, valor: 1000, desconto: 0, frete: 50, outras: 30, somarOutrasDespesasBaseIcms: true, regraIcms: rIcms() });
		expect(r).toMatchObject({ base: 1080, valor: 194.4 });
		const semFrete = icms.calcularICMS({ ctx, valor: 1000, frete: 50, outras: 30, regraIcms: rIcms({ somarFreteBaseIcms: false }) });
		expect(semFrete.base).toBe(1000);
	});
	test('diferimento parcial (CST 51, 40 %): operação 180,00, ICMS 108,00, diferido 72,00', () => {
		const r = icms.calcularICMS({ ctx, valor: 1000, desconto: 0, regraIcms: rIcms({ tratamento: '51', diferimento: 40 }) });
		expect(r).toMatchObject({ base: 1000, valorOperacao: 180, valor: 108, valorDiferido: 72 });
	});
	test('diferimento total no CST 51 mantém a base; em outro CST sem ICMS a base é zero', () => {
		const r51 = icms.calcularICMS({ ctx, valor: 1000, regraIcms: rIcms({ tratamento: '51', diferimento: 100 }) });
		expect(r51).toMatchObject({ base: 1000, valor: 0, valorDiferido: 180 });
		const r00 = icms.calcularICMS({ ctx, valor: 1000, regraIcms: rIcms({ aliquota: 0 }) });
		expect(r00.base).toBe(0);
	});
	test('CST 51 com IPI: IPI fora da redução (defeito 10): 1000 × 80 % + 100 = 900 × 18 % = 162,00', () => {
		const r = icms.calcularICMS({ ctx, valor: 1000, ipiBase: 100, regraIcms: rIcms({ tratamento: '51', incidencia: 80 }) });
		expect(r).toMatchObject({ base: 900, valor: 162 });
		// nos demais CST o IPI fica dentro da redução: (1000 + 100) × 80 % = 880
		expect(icms.calcularICMS({ ctx, valor: 1000, ipiBase: 100, regraIcms: rIcms({ tratamento: '20', incidencia: 80 }) }).base).toBe(880);
	});
	test('ICMS recolhido: 5 % da base 1.000,00 = 50,00', () => {
		expect(icms.calcularICMS({ ctx, valor: 1000, regraIcms: rIcms({ recolhimento: 5 }) }).recolhimento).toEqual({ aliquota: 5, valor: 50 });
	});
	test('importação por dentro: 1.000 ÷ 0,82 = 1.219,51 × 18 % = 219,51', () => {
		const r = icms.calcularICMS({ ctx: { ...ctx, importacao: true }, valor: 1000, regraIcms: rIcms({ importacaoBaseIcms: true }) });
		expect(r).toMatchObject({ base: 1219.51, valor: 219.51 });
	});
	test('crédito do Simples (CSOSN 101, 2,5 %): crédito 25,00 e o item fica sem base e sem ICMS', () => {
		const r = icms.creditoSimples(icms.calcularICMS({ ctx, valor: 1000, regraIcms: rIcms({ tratamento: '101', aliquota: 2.5 }) }));
		expect(r.creditoSimples).toEqual({ aliquota: 2.5, valor: 25 });
		expect(r).toMatchObject({ base: 0, valor: 0 });
	});
	test('desoneração: CST 51 desonera o diferido; CST 40 o ICMS que seria devido, sem base nem valor', () => {
		const r51 = icms.desonerar(icms.calcularICMS({ ctx, valor: 1000, regraIcms: rIcms({ tratamento: '51', diferimento: 40, usarDesoneracao: true }) }), { usarDesoneracao: true });
		expect(r51.desoneracao.valor).toBe(72);
		expect(r51.valor).toBe(108);
		const r40 = icms.desonerar(icms.calcularICMS({ ctx, valor: 1000, regraIcms: rIcms({ tratamento: '40' }) }), { usarDesoneracao: true });
		expect(r40).toMatchObject({ base: 0, valor: 0, desoneracao: { valor: 180, motivo: null } });
		const informado = icms.desonerar(icms.calcularICMS({ ctx, valor: 1000, regraIcms: rIcms({ tratamento: '41' }) }), { usarDesoneracao: true }, 33.333);
		expect(informado.desoneracao.valor).toBe(33.33);
		const sem = icms.desonerar(icms.calcularICMS({ ctx, valor: 1000, regraIcms: rIcms({ tratamento: '51', diferimento: 40 }) }), { usarDesoneracao: false });
		expect(sem.desoneracao.valor).toBe(0);
	});
	test('monofásico (decisão 14): 100 L × R$ 1,2000 = 120,00 (sem dividir por 100); fator da unidade tributável', () => {
		const regra = rIcms({ tratamento: '61', monofasico: { aplica: true, aliquota: 1.2 } });
		expect(icms.monofasico({ quantidade: 100, regraIcms: regra })).toEqual({ quantidadeBase: 100, aliquotaAdRem: 1.2, valor: 120 });
		// 3 caixas de 12 L = 36 L × 1,2 = 43,20
		expect(icms.monofasico({ quantidade: 3, fatorTributavel: 12, regraIcms: regra })).toEqual({ quantidadeBase: 36, aliquotaAdRem: 1.2, valor: 43.2 });
		expect(icms.monofasico({ quantidade: 3, regraIcms: rIcms() }).valor).toBe(0);
	});
});

describe('ICMS-ST', () => {
	const ctx = ctxDe({ ESTADO: 'MG' });
	const itemSt = (regra, extra = {}) => {
		const r = rIcms({ aliquota: 12, aliquotaSt: 18, margemSt: 40, aliquotaSubtracao: 12, ...regra });
		const proprio = icms.calcularICMS({ ctx, valor: 1000, regraIcms: r, ...extra });
		const subtracao = st.calcularSubtracao({ valor: 1000, desconto: 0, regraIcms: r, valorIpi: extra.valorIpi });
		return st.calcularST({ valor: 1000, desconto: 0, quantidade: 10, icms: proprio, subtracao, regraIcms: r, ...extra });
	};
	test('MVA 40 % sem redução: base 1.400,00 × 18 % = 252,00 − ICMS próprio 120,00 uma vez (decisão 1) = 132,00', () => {
		expect(itemSt()).toMatchObject({ base: 1400, valorMva: 400, valor: 132, deducao: 120, modalidade: 4, reducao: 0 });
	});
	test('MVA com redução (incidência 70 %): 1.400 × 70 % = 980 × 18 % = 176,40 − 120 = 56,40', () => {
		expect(itemSt({ incidenciaSt: 70 })).toMatchObject({ base: 980, valor: 56.4, reducao: 30 });
	});
	test('dedução pelo ICMS a subtrair (incidência 50 %): base 500 × 12 % = 60; ST 252 − 60 = 192,00', () => {
		expect(itemSt({ incidenciaSubtracao: 50 })).toMatchObject({ valor: 192, deducao: 60 });
	});
	test('sem alíquota de subtração deduz o ICMS próprio (ponto 1 do fiscal): 252 − 120 = 132,00', () => {
		expect(itemSt({ aliquotaSubtracao: 0 })).toMatchObject({ valor: 132, deducao: 120 });
		// incidência de subtração sem alíquota: também o ICMS próprio
		expect(itemSt({ aliquotaSubtracao: 0, incidenciaSubtracao: 50 })).toMatchObject({ valor: 132, deducao: 120 });
		// com redução (incidência 70 %): 1.400 × 70 % = 980 × 18 % = 176,40 − 120 = 56,40
		expect(itemSt({ aliquotaSubtracao: 0, incidenciaSt: 70 })).toMatchObject({ base: 980, valor: 56.4, deducao: 120 });
	});
	test('IPI na base da ST só com o flag: (1000 + 100) × 1,4 = 1.540 × 18 % = 277,20 − 120 = 157,20', () => {
		expect(itemSt({ somarIpiBaseSt: true }, { valorIpi: 100 })).toMatchObject({ base: 1540, valor: 157.2 });
		expect(itemSt({}, { valorIpi: 100 })).toMatchObject({ base: 1400, valor: 132 });
	});
	test('pauta: 10 un × R$ 150,00 = 1.500 × 18 % = 270 − 120 = 150,00, sem margem (defeito 5)', () => {
		expect(itemSt({ pautaSt: 150 })).toMatchObject({ base: 1500, valorMva: 0, valor: 150, modalidade: 5 });
	});
	test('ST nunca negativa e CST 60 sem ST', () => {
		expect(itemSt({ margemSt: 0, aliquotaSt: 10 })).toMatchObject({ valor: 0, base: 0 });
		expect(itemSt({ tratamento: '60' }).valor).toBe(0);
	});
	test('base dupla 1: (1400 − 168) ÷ 0,82 = 1.502,44; 1.502,439 × 18 % − 168 = 102,44', () => {
		expect(itemSt({ baseCalculoSt: 'DUPLA_1' })).toMatchObject({ base: 1502.44, valor: 102.44, deducao: 0 });
	});
	test('base dupla 2 com FCP 2 % no divisor: 1232 ÷ 0,80 = 1.540; × 6 % = 92,40', () => {
		expect(itemSt({ baseCalculoSt: 'DUPLA_2', somarFcpBaseSt: true }, { aliquotaFcp: 2 })).toMatchObject({ base: 1540, valor: 92.4 });
		// sem o flag o FCP não entra (defeito 3): 1232 ÷ 0,82 = 1.502,44 × 6 % = 90,15
		expect(itemSt({ baseCalculoSt: 'DUPLA_2' }, { aliquotaFcp: 2 })).toMatchObject({ base: 1502.44, valor: 90.15 });
	});
	test('base dupla 3 com FCP: 1400 ÷ 0,80 = 1.750 × 6 % = 105,00; dupla 4: 1400 × 6 % = 84,00 (defeito 2)', () => {
		expect(itemSt({ baseCalculoSt: 'DUPLA_3', somarFcpBaseSt: true }, { aliquotaFcp: 2 })).toMatchObject({ base: 1750, valor: 105 });
		expect(itemSt({ baseCalculoSt: 'DUPLA_4' })).toMatchObject({ base: 1400, valor: 84 });
	});
	test('CTM 5 %: 1.000 × 5 % = 50,00; base da ST = (ICMS 120 + 50) ÷ 18 % = 944,44', () => {
		expect(itemSt({ ctm: 'C', margemSt: 0 }, { ctmPercentual: 5 })).toMatchObject({ valor: 50, base: 944.44 });
	});
});

describe('FCP e FCP-ST', () => {
	const base = { base: 1000, aliquota: 18 };
	test('FCP sobre a base do ICMS: 1.000 × 2 % = 20,00', () => {
		expect(fcp.calcularFCP({ regraFcp: { regraId: 3, aliquota: 2, baseAliquota: 'BASE_ICMS' }, icms: base, st: { base: 0 } }).fcp)
			.toEqual({ regraId: 3, base: 1000, aliquota: 2, valor: 20 });
	});
	test('FCP-ST sobre a base da ST: 1.400 × 2 % = 28,00', () => {
		const r = fcp.calcularFCP({ regraFcp: { aliquota: 2, baseAliquota: 'BASE_ICMSST_DIFAL', somarTotalNota: true }, icms: base, st: { base: 1400, valor: 132 } });
		expect(r.fcpSt).toEqual({ base: 1400, aliquota: 2, valor: 28, somarTotalNota: true });
		expect(r.fcp.valor).toBe(0);
	});
	test('sem regra (ou alíquota 0) não há FCP; com DIFAL o FCP vai para o destino', () => {
		expect(fcp.calcularFCP({ regraFcp: { aliquota: 0 }, icms: base, st: {} }).fcp.valor).toBe(0);
		expect(fcp.calcularFCP({ regraFcp: { aliquota: 2, baseAliquota: 'BASE_ICMS' }, icms: base, st: {}, temDifal: true }).fcp.valor).toBe(0);
	});
	test('FCP próprio só na operação interna (ponto 5 do fiscal); o FCP-ST continua na interestadual', () => {
		const inter = fcp.calcularFCP({ regraFcp: { regraId: 3, aliquota: 2, baseAliquota: 'BASE_ICMS' }, icms: base, st: { base: 0 }, operacaoInterna: false });
		expect(inter.fcp).toEqual({ regraId: 3, base: 0, aliquota: 0, valor: 0 });
		const comSt = fcp.calcularFCP({ regraFcp: { aliquota: 2, baseAliquota: 'BASE_ICMSST_DIFAL' }, icms: base, st: { base: 1400, valor: 132 }, operacaoInterna: false });
		expect(comSt.fcpSt.valor).toBe(28);
		// SP → RJ: interestadual; RJ → RJ: interna; consumidor final presencial sem frete: interna (UF efetiva = origem)
		expect(fcp.operacaoInterna(ctxDe({ ESTADO: 'RJ' }))).toBe(false);
		expect(fcp.operacaoInterna(ctxDe({ ESTADO: 'SP' }))).toBe(true);
		expect(fcp.operacaoInterna(ctxDe({ ESTADO: 'RJ', CONTRIB: 'N', CONSUMIDOR_FINAL: 'S' }, {}, { presenca: 1, frete: 9 }))).toBe(true);
		expect(fcp.operacaoInterna({ origem: { uf: '' }, destino: { uf: 'RJ' } })).toBe(true);
	});
});

describe('DIFAL (decisão 6)', () => {
	const ctx = ctxDe({ ESTADO: 'MG', CONTRIB: 'N', CONSUMIDOR_FINAL: 'S', FIS_JUR: 'F' });
	const regra = (campos = {}) => rIcms({ aliquota: 12, calcularDifal: true, aliquotaDifal: 18, incidenciaDifal: 100, ...campos });
	const calc = (campos = {}, extra = {}) => difal.calcularDIFAL({ ctx, baseIcms: 1000, aliquotaIcms: 12, origem: '0', regraIcms: regra(campos), aliquotaFcp: 2, ...extra });
	test('base única: 1.000 × (18 − 12) % = 60,00; FCP do destino 2 % = 20,00', () => {
		expect(calc()).toMatchObject({ aplica: true, base: 1000, aliquotaInterna: 18, aliquotaInterestadual: 12, valor: 60, valorRemetente: 0, partilhaDestino: 100, fcp: { base: 1000, aliquota: 2, valor: 20 } });
	});
	test('base dupla: (1000 − 120) ÷ 0,82 = 1.073,17; × 18 % − 120 = 73,17; FCP 21,46 sobre a mesma base', () => {
		expect(calc({ baseDifal: 'DUPLA' })).toMatchObject({ base: 1073.17, valor: 73.17, tipoBase: 'DUPLA', fcp: { base: 1073.17, valor: 21.46 } });
	});
	test('origem importada (1, 2, 3, 8) usa 4 %: 1.000 × (18 − 4) % = 140,00; origem 6 usa a do item', () => {
		expect(calc({}, { origem: '1' })).toMatchObject({ aliquotaInterestadual: 4, valor: 140 });
		expect(calc({}, { origem: '8' }).aliquotaInterestadual).toBe(4);
		expect(calc({}, { origem: '6' })).toMatchObject({ aliquotaInterestadual: 12, valor: 60 });
	});
	test('incidência do DIFAL entra na alíquota interna: 18 × 50 % = 9 < 12 → nunca negativo', () => {
		expect(calc({ incidenciaDifal: 50 })).toMatchObject({ aplica: true, aliquotaInterna: 9, valor: 0 });
	});
	test('ZERO: base e alíquotas informadas, DIFAL e FCP do destino 0 (ponto 3 do fiscal); FIXO igual a REGRA', () => {
		expect(calc({}, { modo: 'ZERO' })).toMatchObject({ aplica: true, base: 1000, aliquotaInterna: 18, aliquotaInterestadual: 12, valor: 0, fcp: { base: 1000, aliquota: 2, valor: 0 } });
		expect(calc({}, { modo: 'FIXO' })).toMatchObject({ valor: 60, fcp: { valor: 20 } });
	});
	test('FCP no divisor da base dupla para as UFs do parâmetro (ponto 4): (1000 − 120) ÷ (1 − 0,20) = 1.100; × 18 % − 120 = 78,00; FCP 22,00', () => {
		expect(calc({ baseDifal: 'DUPLA' }, { ufsFcpNoDivisor: 'RJ, MG' })).toMatchObject({ base: 1100, valor: 78, fcpNoDivisor: true, fcp: { base: 1100, valor: 22 } });
		// UF de destino (MG) fora da lista: como antes, sem o FCP (1.073,17)
		expect(calc({ baseDifal: 'DUPLA' }, { ufsFcpNoDivisor: ['RJ'] })).toMatchObject({ base: 1073.17, valor: 73.17, fcpNoDivisor: false });
		// base única e sem alíquota de FCP: o parâmetro não muda nada
		expect(calc({}, { ufsFcpNoDivisor: 'MG' })).toMatchObject({ base: 1000, valor: 60, fcpNoDivisor: false });
		expect(calc({ baseDifal: 'DUPLA' }, { ufsFcpNoDivisor: 'MG', aliquotaFcp: 0 })).toMatchObject({ base: 1073.17, fcpNoDivisor: false });
		expect([...difal.listaUfs('rj;mg, x, SPP, ex')]).toEqual(['RJ', 'MG', 'EX']);
	});
	test('sem DIFAL: contribuinte, mesma UF, exterior, base zero, regra sem o flag, presencial com o parâmetro', () => {
		const contribuinte = ctxDe({ ESTADO: 'MG', CONTRIB: 'S', CONSUMIDOR_FINAL: 'S' });
		expect(difal.calcularDIFAL({ ctx: contribuinte, baseIcms: 1000, aliquotaIcms: 12, regraIcms: regra() }).aplica).toBe(false);
		expect(difal.calcularDIFAL({ ctx: ctxDe({ CONTRIB: 'N', CONSUMIDOR_FINAL: 'S' }), baseIcms: 1000, aliquotaIcms: 18, regraIcms: regra() }).aplica).toBe(false);
		expect(difal.calcularDIFAL({ ctx: ctxDe({ ESTADO: 'EX', CONTRIB: 'N', CONSUMIDOR_FINAL: 'S' }), baseIcms: 1000, regraIcms: regra() }).aplica).toBe(false);
		expect(calc({}, { baseIcms: 0 }).aplica).toBe(false);
		expect(calc({ calcularDifal: false }).aplica).toBe(false);
		const presencial = ctxDe({ ESTADO: 'MG', CONTRIB: 'N', CONSUMIDOR_FINAL: 'S' }, {}, { presenca: 1, frete: 0 });
		expect(difal.calcularDIFAL({ ctx: presencial, baseIcms: 1000, aliquotaIcms: 12, regraIcms: regra(), vendaEstadualPresencial: true }).aplica).toBe(false);
		// presencial sem frete: UF de destino efetiva = origem → operação interna
		const semFrete = ctxDe({ ESTADO: 'MG', CONTRIB: 'N', CONSUMIDOR_FINAL: 'S' }, {}, { presenca: 1, frete: 9 });
		expect(difal.calcularDIFAL({ ctx: semFrete, baseIcms: 1000, aliquotaIcms: 12, regraIcms: regra() }).aplica).toBe(false);
	});
});

describe('PIS/COFINS (decisão 4)', () => {
	const regra = (campos = {}) => ({
		regraId: 4, cstPis: '01', cstCofins: '01', aliquotaPis: 1.65, aliquotaCofins: 7.6, indiceIncidenciaPis: 1, indiceIncidenciaCofins: 1,
		ipiNaBasePis: true, ipiNaBaseCofins: true, iiNaBasePis: true, iiNaBaseCofins: true, outrasDespesasNaBasePis: true,
		outrasDespesasNaBaseCofins: true, ...campos,
	});
	test('ICMS excluído da base por item: 1.000 − 180 = 820; PIS 13,53; COFINS 62,32', () => {
		const r = pisCofins.calcularPisCofins({ valor: 1000, desconto: 0, valorIcms: 180, regraCofins: regra() });
		expect(r.pis).toMatchObject({ cst: '01', base: 820, valor: 13.53 });
		expect(r.cofins).toMatchObject({ base: 820, valor: 62.32 });
	});
	test('sem o índice 1 o ICMS fica na base: 1.000 × 1,65 % = 16,50', () => {
		expect(pisCofins.calcularPisCofins({ valor: 1000, valorIcms: 180, regraCofins: regra({ indiceIncidenciaPis: 0 }) }).pis.valor).toBe(16.5);
	});
	test('desconto sempre fora; frete/seguro/outras com "frete na base"; ICMS-ST da última entrada', () => {
		// 1000 − 100 + (50 + 10 + 20) − 30 de ST − 162 de ICMS = 788
		const r = pisCofins.calcularPisCofins({ valor: 1000, desconto: 100, frete: 50, seguro: 10, outras: 20, valorIcms: 162, icmsStUltimaEntrada: 30, regraCofins: regra({ freteNaBase: true, subtrairIcmsStBasePis: true }) });
		expect(r.pis.base).toBe(788);
		expect(r.cofins.base).toBe(818);
	});
	test('"não incide" tira só o que estava na base: IPI nunca; II só por dentro; outras só com frete na base', () => {
		const semIpi = pisCofins.calcularPisCofins({ valor: 1000, valorIcms: 0, valorIpi: 100, regraCofins: regra({ ipiNaBasePis: false }) });
		expect(semIpi.pis.base).toBe(1000);
		// II por dentro de 50 no valor de 1000: 950
		expect(pisCofins.calcularPisCofins({ valor: 1000, valorII: 50, iiNoValor: true, regraCofins: regra({ iiNaBasePis: false }) }).pis.base).toBe(950);
		expect(pisCofins.calcularPisCofins({ valor: 1000, valorII: 50, iiNoValor: false, regraCofins: regra({ iiNaBasePis: false }) }).pis.base).toBe(1000);
		// outras 20: com frete na base entra e sai (1000 + 20 − 20); sem frete na base não entra nem sai
		expect(pisCofins.calcularPisCofins({ valor: 1000, outras: 20, regraCofins: regra({ freteNaBase: true, outrasDespesasNaBasePis: false }) }).pis.base).toBe(1000);
		expect(pisCofins.calcularPisCofins({ valor: 1000, outras: 20, regraCofins: regra({ outrasDespesasNaBasePis: false }) }).pis.base).toBe(1000);
		expect(pisCofins.calcularPisCofins({ valor: 100, valorIcms: 180, regraCofins: regra() }).pis.base).toBe(0);
	});
	test('CST 04 a 09: sem base e sem valor (1000 com CST 06 → base 0)', () => {
		const r = pisCofins.calcularPisCofins({ valor: 1000, regraCofins: regra({ cstPis: '06', cstCofins: '08', aliquotaPis: 0, aliquotaCofins: 0 }) });
		expect([r.pis.base, r.cofins.base, r.pis.valor]).toEqual([0, 0, 0]);
		expect(pisCofins.calcularPisCofins({ valor: 1000, regraCofins: regra({ cstPis: '01' }) }).pis.base).toBe(1000);
	});
	test('CST 49 com alíquota 0 vai sem base (ponto 9 do fiscal); CST 49 com alíquota mantém a base', () => {
		const r = pisCofins.calcularPisCofins({ valor: 1000, regraCofins: regra({ cstPis: '49', cstCofins: '49', aliquotaPis: 0, aliquotaCofins: 0 }) });
		expect([r.pis.base, r.cofins.base, r.pis.valor, r.cofins.valor]).toEqual([0, 0, 0, 0]);
		const comAliquota = pisCofins.calcularPisCofins({ valor: 1000, valorIcms: 0, regraCofins: regra({ cstPis: '49', cstCofins: '49', aliquotaPis: 0.65, aliquotaCofins: 0 }) });
		expect([comAliquota.pis.base, comAliquota.pis.valor, comAliquota.cofins.base]).toEqual([1000, 6.5, 0]);
	});
	test('sem regra: CST 99 e nada a recolher', () => {
		const r = pisCofins.calcularPisCofins({ valor: 1000, regraCofins: { aliquotaPis: 0, aliquotaCofins: 0, ipiNaBasePis: true, ipiNaBaseCofins: true, iiNaBasePis: true, iiNaBaseCofins: true, outrasDespesasNaBasePis: true, outrasDespesasNaBaseCofins: true } });
		expect(r.pis).toMatchObject({ cst: '99', valor: 0 });
	});
});
