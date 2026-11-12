/*
 * Serviços, retenções e IBS/CBS (services/fiscal/tributacao/calculo/servico.js, calculo/ibscbs.js, servicos.js e a
 * integração do IBS/CBS em produtos.js e totais.js), com o banco simulado. Contas conferidas à mão no título de cada
 * teste. Rodar: npx jest test/fiscal
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => 'teste_publico', PRI: () => 'teste_principal', FIN: () => 'teste_financeiro',
	consultar: jest.fn(), primeira: jest.fn(),
}));

const banco = require('../../services/fiscal/tributacao/banco');
const ibsCbsCalc = require('../../services/fiscal/tributacao/calculo/ibscbs');
const servicoCalc = require('../../services/fiscal/tributacao/calculo/servico');
const { calcularItem } = require('../../services/fiscal/tributacao/calculo/item');
const { calcularTotais, calcularTotalNota } = require('../../services/fiscal/tributacao/calculo/totais');
const { calcularServicos } = require('../../services/fiscal/tributacao/servicos');
const { calcularProdutos } = require('../../services/fiscal/tributacao/produtos');
const regraIcms = require('../../services/fiscal/tributacao/regras/icms');
const regraIpi = require('../../services/fiscal/tributacao/regras/ipi');
const regraFcp = require('../../services/fiscal/tributacao/regras/fcp');
const regraCofins = require('../../services/fiscal/tributacao/regras/cofins');
const regraIssqn = require('../../services/fiscal/tributacao/regras/issqn');
const regraContrib = require('../../services/fiscal/tributacao/regras/contribuicao_previdenciaria');
const regraIbsCbs = require('../../services/fiscal/tributacao/regras/ibscbs');
const { montarCabecalho } = require('../../services/fiscal/tributacao/contexto');

const EMPRESA = { FILIAL: 1, ESTADO: 'PR', SUFRAMA: '', ATIV_EMPR: 'S', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 4106902, INDICADOR_PRESENCA: 0, FRETE: 'C', TIPO_DESC_TRIBUT: 'E', REGIME_TRIBUT_SERVICO: 'N' };
const TRANSACAO = { ID: 7, CODIGO: 19, TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N' };
const cliente = (campos = {}) => ({ CODIGO: 10, ESTADO: 'PR', SUFRAMA: '', ATIV_EMPR: 'R', REGIME_TRIBUT: 'N', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 4106902, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: -1, FRETE: 'C', ...campos });
const ctxDe = (cli = {}, emp = {}) => montarCabecalho({ empresa: { ...EMPRESA, ...emp }, parceiro: cliente(cli), tipoParceiro: 'C', transacao: TRANSACAO });

/** Regra de IBS/CBS no formato de regras/ibscbs.js (2026: IBS estadual 0,1 %, CBS 0,9 %). */
const ibs = (extra = {}) => ({
	...regraIbsCbs.SEM_REGRA, regraId: 5, situacaoTributaria: '000', regimeTributacao: 'TRIBUTACAO_PADRAO',
	classificacaoTributariaId: 1, classificacaoTributariaCodigo: '000001', aliquotaIbsEstadual: 0.1, aliquotaCbs: 0.9, ...extra,
});

/** Regras de uma linha de serviço. */
const regrasServico = ({ iss = {}, cofins = {}, contribuicao = null, ibscbs = ibs() } = {}) => ({
	cfop: { regraId: 30, cfop: '5933' },
	issqn: { ...regraIssqn.semRegra(), regraId: 2, aliquota: 5, ...iss },
	cofins: { ...regraCofins.semRegra(), regraId: 11, cstPis: '01', cstCofins: '01', aliquotaPis: 0.65, aliquotaCofins: 3, aliquotaCsll: 1, ...cofins },
	contribuicao: contribuicao ? { ...regraContrib.semRegra(), ...contribuicao } : regraContrib.semRegra(),
	ibscbs,
});

describe('IBS/CBS do item (calculo/ibscbs.js)', () => {
	test('base 820 (1.000 − 0 − ICMS 180): IBS estadual 0,1 % = 0,82; CBS 0,9 % = 7,38; municipal 0', () => {
		const r = ibsCbsCalc.calcularIbsCbs({ base: 820, regra: ibs() });
		expect(r).toMatchObject({ regraId: 5, cst: '000', classificacaoTributaria: '000001', base: 820 });
		expect(r.ibsEstadual).toMatchObject({ aliquota: 0.1, aliquotaEfetiva: 0.1, valor: 0.82 });
		expect(r.ibsMunicipal.valor).toBe(0);
		expect(r.cbs).toMatchObject({ aliquota: 0.9, aliquotaEfetiva: 0.9, valor: 7.38 });
	});
	test('redução de 60 % na CBS: efetiva 0,9 − 0,54 = 0,36 %; 1.000 × 0,36 % = 3,60', () => {
		const r = ibsCbsCalc.calcularIbsCbs({ base: 1000, regra: ibs({ reducaoAliquotaCbs: 60 }) });
		expect(r.cbs).toMatchObject({ reducao: 60, aliquotaEfetiva: 0.36, valor: 3.6 });
	});
	test('diferimento de 50 % no IBS estadual: cheio 1,00; diferido 0,50; devido 0,50', () => {
		const r = ibsCbsCalc.calcularIbsCbs({ base: 1000, regra: ibs({ diferimentoIbsEstadual: 50 }) });
		expect(r.ibsEstadual).toMatchObject({ diferimento: 50, valorDiferido: 0.5, valor: 0.5 });
	});
	test('regime NENHUM (CST 410): base 0 e valores 0, CST e classificação continuam', () => {
		const r = ibsCbsCalc.calcularIbsCbs({ base: 1000, regra: ibs({ situacaoTributaria: '410', regimeTributacao: 'NENHUM' }) });
		expect(r).toMatchObject({ cst: '410', base: 0, classificacaoTributaria: '000001' });
		expect(r.cbs.valor).toBe(0);
	});
	test('devolução com a flag: CBS 7,38 − devolvido 2,00 = 5,38; devolvido 10,00 → 0 e aviso (D29); sem a flag não desconta', () => {
		const regra = ibs({ devolucaoCbs: 'S' });
		expect(ibsCbsCalc.calcularIbsCbs({ base: 820, regra, devolvido: { cbs: 2 } }).cbs).toMatchObject({ devolucao: 'S', valorDevolvido: 2, valor: 5.38 });
		const negativo = ibsCbsCalc.calcularIbsCbs({ base: 820, regra, devolvido: { cbs: 10 } });
		expect(negativo.cbs.valor).toBe(0);
		expect(negativo.avisos).toEqual(['Tributo devolvido maior que o CBS do item: valor 0']);
		expect(ibsCbsCalc.calcularIbsCbs({ base: 820, regra: ibs(), devolvido: { cbs: 2 } }).cbs.valor).toBe(7.38);
	});
	test('tributação regular: 820 × 0,9 % = 7,38 sem redução nem diferimento', () => {
		const r = ibsCbsCalc.calcularIbsCbs({ base: 820, regra: ibs({ reducaoAliquotaCbs: 60, situacaoTributariaRegular: '000', aliquotaCbsRegular: 0.9 }) });
		expect(r.cbs.valor).toBe(2.95); // 820 × 0,36 % = 2,952
		expect(r.regular).toMatchObject({ cst: '000', cbs: { aliquota: 0.9, valor: 7.38 } });
	});
	test('arredondamento por item: 333,33 × 0,9 % = 2,99997 → 3,00; × 0,1 % = 0,33333 → 0,33; base negativa → 0', () => {
		const r = ibsCbsCalc.calcularIbsCbs({ base: 333.33, regra: ibs() });
		expect([r.cbs.valor, r.ibsEstadual.valor]).toEqual([3, 0.33]);
		expect(ibsCbsCalc.calcularIbsCbs({ base: -5, regra: ibs() }).base).toBe(0);
	});
	test('sem regra: tudo zero; totais somam itens e o CBS regular soma o regular (D25)', () => {
		expect(ibsCbsCalc.calcularIbsCbs({ base: 100, regra: null })).toMatchObject({ regraId: 0, base: 100, cbs: { valor: 0 } });
		const a = ibsCbsCalc.calcularIbsCbs({ base: 820, regra: ibs({ aliquotaCbsRegular: 1 }) });
		const b = ibsCbsCalc.calcularIbsCbs({ base: 333.33, regra: ibs() });
		const t = ibsCbsCalc.totalizar([a, b, undefined]);
		// 0,82 + 0,33 = 1,15; 7,38 + 3,00 = 10,38; regular 8,20 + 0
		expect(t).toMatchObject({ base: 1153.33, ibsEstadual: 1.15, ibs: 1.15, cbs: 10.38, regularCbs: 8.2 });
	});
});

describe('IBS/CBS nos produtos (decisão 5)', () => {
	const regrasProduto = (ibscbs) => ({
		icms: { ...regraIcms.semRegra('0'), regraId: 1, tratamento: '00', cst: '000', aliquota: 18, incidencia: 100 },
		ipi: { ...regraIpi.SEM_REGRA }, fcp: { ...regraFcp.SEM_REGRA }, cofins: regraCofins.semRegra(), cfop: { regraId: 9, cfop: '5102' },
		...(ibscbs ? { ibscbs } : {}),
	});
	test('item 10 × 100,00 com desconto 50,00 (explícito, fica na base do ICMS): ICMS 180,00; base IBS/CBS 1.000 − 50 − 180 = 770,00; CBS 6,93; IBS 0,77', () => {
		const r = calcularItem(ctxDe(), { quantidade: 10, valorUnitario: 100, desconto: 50 }, regrasProduto(ibs()));
		expect(r.icms.valor).toBe(180);
		expect(r.ibscbs).toMatchObject({ base: 770, ibsEstadual: { valor: 0.77 }, cbs: { valor: 6.93 } });
		// IBS/CBS não entram no total do item
		expect(r.total).toBe(950);
	});
	test('regras sem ibscbs (etapa 2): IBS/CBS zerado e totais com ibscbs = 0', () => {
		const r = calcularItem(ctxDe(), { quantidade: 1, valorUnitario: 100 }, regrasProduto(null));
		expect(r.ibscbs).toMatchObject({ regraId: 0, cbs: { valor: 0 } });
		expect(calcularTotais([r]).ibscbs).toMatchObject({ cbs: 0, ibs: 0 });
	});
	test('calcularProdutos com a regra no Map: dois itens de 100,00 → bases 82,00; CBS 0,74 + 0,74 = 1,48 no total', async () => {
		banco.consultar.mockReset();
		banco.primeira.mockReset();
		banco.consultar.mockImplementation(async (sql) => (/cad_prod/.test(sql)
			? [{ CODIGO: 100, GRUPO: 1, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 5, TIPO: 0, ORIGEM: '0', CEST: '', PPB: '' }] : []));
		banco.primeira.mockResolvedValue(null);
		const r = await calcularProdutos(ctxDe(), [{ produto: 100, quantidade: 1, valorUnitario: 100 }, { produto: 100, quantidade: 1, valorUnitario: 100 }],
			{ parametros: { calculoDifal: 'REGRA', vendaEstadualPresencial: false }, regras: new Map([[100, regrasProduto(ibs())]]) });
		expect(r.itens.map((i) => i.ibscbs.base)).toEqual([82, 82]);
		expect(r.totais.ibscbs).toMatchObject({ base: 164, cbs: 1.48, ibsEstadual: 0.16 });
		expect(r.totais.totalNota).toBe(200);
	});
});

describe('linha de serviço (calculo/servico.js)', () => {
	test('2 × 500,00 com ISS 5 %: ISS 50,00; PIS 6,50; COFINS 30,00; CSLL 10,00; IBS/CBS sobre 1.000 − 50 = 950: CBS 8,55, IBS 0,95', () => {
		const r = servicoCalc.calcularServicoItem({ quantidade: 2, valorUnitario: 500 }, regrasServico());
		expect(r).toMatchObject({ valor: 1000, liquido: 1000, total: 1000, cfop: { cfop: '5933' } });
		expect(r.iss).toMatchObject({ base: 1000, aliquota: 5, valor: 50, reter: false, retido: 0 });
		expect([r.pis.valor, r.cofins.valor, r.csll.valor]).toEqual([6.5, 30, 10]);
		expect(r.pis.cst).toBe('01');
		expect(r.ibscbs).toMatchObject({ base: 950, cbs: { valor: 8.55 }, ibsEstadual: { valor: 0.95 } });
	});
	test('percentual de serviço 40 % forma a base do ISS: 1.000 × 40 % = 400; ISS 20,00; base do INSS 400; IBS/CBS sobre 980', () => {
		const r = servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 1000, percentualServico: 40 }, regrasServico());
		expect(r.iss).toMatchObject({ base: 400, valor: 20 });
		expect(r.inss.base).toBe(400);
		expect(r.pis.base).toBe(1000);
		expect(r.ibscbs.base).toBe(980);
	});
	test('desconto 100,00 em 1.000: líquido 900; ISS 45,00; PIS 5,85; COFINS 27,00; CSLL 9,00', () => {
		const r = servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 1000, desconto: 100 }, regrasServico());
		expect([r.liquido, r.iss.valor, r.pis.valor, r.cofins.valor, r.csll.valor]).toEqual([900, 45, 5.85, 27, 9]);
	});
	test('responsável TOMADOR retém mesmo com a regra sem reter; PRESTADOR não retém com a regra retendo (D9)', () => {
		const t = servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 200 }, regrasServico(), { responsavelRetencaoIss: 'T' });
		expect(t.iss).toMatchObject({ valor: 10, reter: true, retido: 10, responsavelRetencao: 'T' });
		const p = servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 200 }, regrasServico({ iss: { reter: true, responsavelRetencao: 'T' } }), { responsavelRetencaoIss: 'P' });
		expect(p.iss).toMatchObject({ valor: 10, reter: false, retido: 0, responsavelRetencao: 'P' });
		const regra = servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 200 }, regrasServico({ iss: { reter: true } }));
		expect(regra.iss.retido).toBe(10);
	});
	test('linha não considerada (cortesia sem custeio): tudo zero (D6); transação sem tributos: ISS e PIS/COFINS 0, IBS/CBS pela regra (ponto 14 do fiscal)', () => {
		const c = servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 300, considerado: false }, regrasServico());
		expect(c).toMatchObject({ considerado: false, iss: { valor: 0 }, pis: { valor: 0 }, ibscbs: { base: 0, cbs: { valor: 0 } } });
		const s = servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 300 }, regrasServico(), { calculaTributos: false });
		// IBS/CBS sobre 300 − 0 de ISS: CBS 0,9 % = 2,70; IBS estadual 0,1 % = 0,30
		expect(s).toMatchObject({ liquido: 300, iss: { valor: 0, aliquota: 0 }, cofins: { valor: 0, cst: '99' }, inss: { base: 0 },
			ibscbs: { base: 300, cbs: { valor: 2.7 }, ibsEstadual: { valor: 0.3 } } });
	});
	test('contribuição previdenciária 1 % da regra: 1.000 × 1 % = 10,00 (informativa)', () => {
		const r = servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 1000 }, regrasServico({ contribuicao: { regraId: 3, aliquota: 1 } }));
		expect(r.contribuicaoPrevidenciaria).toMatchObject({ regraId: 3, base: 1000, aliquota: 1, valor: 10 });
	});
	test('dedução 90,00 rateada entre as linhas com ISS pela base: [600, 400 sem ISS, 300] → [60, 0, 30]; ISS (600 − 60) × 5 % = 27,00 e (300 − 30) × 2 % = 5,40', () => {
		const partes = servicoCalc.ratearDeducao([600, 400, 300], [5, 0, 2], 90);
		expect(partes).toEqual([60, 0, 30]);
		const l1 = servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 600, deducaoIss: partes[0] }, regrasServico());
		const l3 = servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 300, deducaoIss: partes[2] }, regrasServico({ iss: { aliquota: 2 } }));
		expect([l1.iss.base, l1.iss.valor, l3.iss.base, l3.iss.valor]).toEqual([540, 27, 270, 5.4]);
		expect(servicoCalc.ratearDeducao([600, 400], [5, 5], 0)).toEqual([0, 0]);
	});
	test('linha considerada: A sempre; C/G/D só com o custeio da transação; P nunca', () => {
		const custeio = { cortesia: true, garantia: false, repasse: true };
		expect(['A', '', 'C', 'G', 'D', 'P'].map((s) => servicoCalc.linhaConsiderada(s, custeio))).toEqual([true, true, true, false, true, false]);
	});
	test('percentual: informado vale; senão o do cliente na saída; município de incidência mantém (ponto 10 do fiscal) ou zera com a opção do desktop', () => {
		expect(servicoCalc.percentualDaLinha({ informado: 30, cadastro: 60 })).toBe(30);
		expect(servicoCalc.percentualDaLinha({ cadastro: 60 })).toBe(60);
		expect(servicoCalc.percentualDaLinha({ cadastro: 60, saida: false })).toBe(0);
		expect(servicoCalc.percentualDaLinha({ informado: 30, municipioIncidencia: 4113700 })).toBe(30);
		expect(servicoCalc.percentualDaLinha({ cadastro: 60, municipioIncidencia: 4113700 })).toBe(60);
		expect(servicoCalc.percentualDaLinha({ informado: 30, municipioIncidencia: 4113700, manterComMunicipioIncidencia: false })).toBe(0);
	});
});

describe('totais e retenções dos serviços (decisão 8)', () => {
	const linha = (valor, regras = regrasServico(), opcoes = {}, entrada = {}) => servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: valor, ...entrada }, regras, opcoes);

	test('IRRF 1,5 % com prestador normal e tomador PJ: 1.000 × 1,5 % = 15,00; tomador PF → 0', () => {
		const itens = [linha(1000)];
		expect(servicoCalc.calcularTotaisServicos(itens, { ctx: ctxDe(), aliquotaIrrf: 1.5 }).irrf).toMatchObject({ aplica: true, base: 1000, valor: 15 });
		expect(servicoCalc.calcularTotaisServicos(itens, { ctx: ctxDe({ FIS_JUR: 'F' }), aliquotaIrrf: 1.5 }).irrf).toMatchObject({ aplica: false, valor: 0 });
	});
	test('INSS 11 % por linha com o percentual da própria linha (D19): 1.000 × 40 % + 500 = 900; 900 × 11 % = 99,00', () => {
		const itens = [linha(1000, regrasServico(), {}, { percentualServico: 40 }), linha(500)];
		expect(servicoCalc.calcularTotaisServicos(itens, { ctx: ctxDe(), aliquotaInss: 11 }).inss).toMatchObject({ base: 900, valor: 99 });
	});
	test('caixas marcadas: total 1.000 − ISS retido 50 − INSS 110 − IRRF 15 − CSLL 10 (sem linha retida, caixa subtrai o total) = 815,00', () => {
		const itens = [linha(1000, regrasServico({ iss: { reter: true } }))];
		const t = servicoCalc.calcularTotaisServicos(itens, {
			ctx: ctxDe(), aliquotaIrrf: 1.5, aliquotaInss: 11, subtrair: { iss: true, inss: true, irrf: true, csll: true },
		});
		expect(t.retencoes.subtraido).toEqual({ iss: 50, inss: 110, irrf: 15, csll: 10, pis: 0, cofins: 0 });
		expect(t.totalNota).toBe(815);
	});
	test('caixas desmarcadas: valores calculados e guardados, nada sai do total além do ISS retido (padrão) → 950,00', () => {
		const itens = [linha(1000, regrasServico({ iss: { reter: true } }))];
		const t = servicoCalc.calcularTotaisServicos(itens, { ctx: ctxDe(), aliquotaIrrf: 1.5, aliquotaInss: 11 });
		expect([t.irrf.valor, t.inss.valor, t.csll, t.issRetido]).toEqual([15, 110, 10, 50]);
		expect(t.totalNota).toBe(950);
		expect(servicoCalc.calcularTotaisServicos(itens, { ctx: ctxDe(), subtrair: { iss: false } }).totalNota).toBe(1000);
	});
	test('PIS/COFINS/CSLL retidos pela regra: 6,50 + 30,00 + 10,00 = 46,50 ≥ mínimo 10 → saem do total: 1.000 − 46,50 = 953,50', () => {
		const regras = regrasServico({ cofins: { reterValor: true, valorMinimoRetencao: 10 } });
		const t = servicoCalc.calcularTotaisServicos([linha(1000, regras)], { ctx: ctxDe() });
		expect(t.retencoes).toMatchObject({ pis: 6.5, cofins: 30, csll: 10, valorMinimo: 10, abaixoDoMinimo: false, total: 46.5 });
		expect(t.totalNota).toBe(953.5);
	});
	test('retidos 46,50 abaixo do mínimo 50,00: retenção 0 com aviso; PIS 6,50 próprio continua (D5)', () => {
		const regras = regrasServico({ cofins: { reterValor: true, valorMinimoRetencao: 50 } });
		const t = servicoCalc.calcularTotaisServicos([linha(1000, regras)], { ctx: ctxDe() });
		expect(t.retencoes).toMatchObject({ pis: 0, cofins: 0, csll: 0, abaixoDoMinimo: true, total: 0 });
		expect(t.pis).toBe(6.5);
		expect(t.avisos).toEqual(['PIS/COFINS/CSLL retidos (R$ 46.50) abaixo do valor mínimo de retenção (R$ 50.00): não retidos']);
		expect(t.totalNota).toBe(1000);
	});
	test('base do ISS da nota soma só as linhas com alíquota > 0 (D4): 600 + 300; ISS 30,00 + 6,00', () => {
		const itens = [linha(600), linha(400, regrasServico({ iss: { aliquota: 0 } })), linha(300, regrasServico({ iss: { aliquota: 2 } }))];
		const t = servicoCalc.calcularTotaisServicos(itens, { ctx: ctxDe() });
		expect([t.baseIss, t.iss, t.liquido]).toEqual([900, 36, 1300]);
	});
	test('linha não considerada fica fora do total e dos tributos (D6)', () => {
		const itens = [linha(1000), linha(500, regrasServico(), {}, { considerado: false })];
		const t = servicoCalc.calcularTotaisServicos(itens, { ctx: ctxDe() });
		expect([t.servicos, t.iss, t.pis]).toEqual([1000, 50, 6.5]);
	});
});

describe('calcularServicos (banco simulado)', () => {
	beforeEach(() => {
		banco.consultar.mockReset();
		banco.primeira.mockReset();
		banco.consultar.mockImplementation(async (sql) => (/cad_serv/.test(sql)
			? [{ CODIGO: 39, GRUPO: 7, CODIGO_LISTA_SERVICO: 174 }, { CODIGO: 40, GRUPO: 7, CODIGO_LISTA_SERVICO: 0 }] : []));
		banco.primeira.mockImplementation(async (sql) => (/cidades_cliente/.test(sql) ? { PERC_SERVICO: '60.00', PERC_MATERIAL: '40.00' } : null));
	});
	const parametros = { aliquotaIrrf: 1.5, aliquotaInss: 11, custeio: { cortesia: false, garantia: false, repasse: false } };

	test('desconto do cabeçalho 10,00 rateado entre 300 e 100 (truncado): 7,50 e 2,50; cortesia sem custeio fora; percentual do cliente 60 %', async () => {
		const mapa = new Map([[39, regrasServico()], [40, regrasServico()]]);
		const r = await calcularServicos(ctxDe(), [
			{ servico: 39, quantidade: 1, valorUnitario: 300 },
			{ servico: 40, quantidade: 1, valorUnitario: 100 },
			{ servico: 40, quantidade: 1, valorUnitario: 50, status: 'C' },
		], { parametros, regras: mapa, cabecalho: { desconto: 10 } });
		expect(r.itens.map((i) => i.desconto)).toEqual([7.5, 2.5, 0]);
		// ISS linha 1: 292,50 × 60 % = 175,50 × 5 % = 8,775 → 8,78; linha 2: 97,50 × 60 % = 58,50 × 5 % = 2,925 → 2,93
		expect(r.itens.map((i) => i.iss.valor)).toEqual([8.78, 2.93, 0]);
		expect(r.itens[2].considerado).toBe(false);
		// IRRF (292,50 + 97,50) × 1,5 % = 5,85; INSS (175,50 + 58,50) × 11 % = 25,74
		expect(r.totais).toMatchObject({ servicos: 400, desconto: 10, liquido: 390, iss: 11.71, irrf: { valor: 5.85 }, inss: { base: 234, valor: 25.74 } });
		expect(r.totais.issCabecalho).toMatchObject({ responsavelRetencao: 'P' });
		expect(r.avisos).toEqual([]);
	});
	test('município de incidência informado: percentual do cliente nesse município (ponto 10 do fiscal); a dedução 20,00 vai toda para a única linha: 400 × 60 % − 20 = 220 × 5 % = 11,00', async () => {
		const mapa = new Map([[39, regrasServico()]]);
		const r = await calcularServicos(ctxDe(), [{ servico: 39, quantidade: 1, valorUnitario: 400 }],
			{ parametros, regras: mapa, municipioIncidenciaIss: 4113700, cabecalho: { deducoesIss: 20 } });
		expect(r.itens[0]).toMatchObject({ percentualServico: 60, iss: { base: 220, deducao: 20, valor: 11 } });
		// o percentual é lido pelo IBGE do município de incidência
		const leitura = banco.primeira.mock.calls.find((c) => /cidades_cliente/.test(c[0]));
		expect(JSON.stringify(leitura[1])).toContain('4113700');
		// IBS/CBS sobre 400 − 11 = 389: CBS 3,501 → 3,50; IBS 0,389 → 0,39
		expect(r.itens[0].ibscbs).toMatchObject({ base: 389, cbs: { valor: 3.5 }, ibsEstadual: { valor: 0.39 } });
		expect(r.totais.ibscbs).toMatchObject({ cbs: 3.5, ibs: 0.39 });
	});
	test('município de incidência com a opção do desktop (manterPercentualComMunicipioIncidencia: false) zera o percentual: (400 − 20) × 5 % = 19,00', async () => {
		const mapa = new Map([[39, regrasServico()]]);
		const r = await calcularServicos(ctxDe(), [{ servico: 39, quantidade: 1, valorUnitario: 400 }],
			{ parametros, regras: mapa, municipioIncidenciaIss: 4113700, cabecalho: { deducoesIss: 20 }, manterPercentualComMunicipioIncidencia: false });
		expect(r.itens[0]).toMatchObject({ percentualServico: 0, iss: { base: 380, deducao: 20, valor: 19 } });
		expect(r.itens[0].ibscbs).toMatchObject({ base: 381, cbs: { valor: 3.43 }, ibsEstadual: { valor: 0.38 } });
	});
	test('busca as regras quando não há Map: CFOP, PIS/COFINS com o CFOP, ISS com o município, contribuição e IBS/CBS pelo serviço', async () => {
		await calcularServicos(ctxDe(), [{ servico: 39, quantidade: 1, valorUnitario: 100, percentualServico: 100 }], { parametros });
		const sqls = banco.consultar.mock.calls.map((c) => c[0]);
		expect(sqls.some((s) => /regras_cofins/.test(s))).toBe(true);
		expect(sqls.some((s) => /regras_issqn/.test(s))).toBe(true);
		expect(sqls.some((s) => /regras_contribprev/.test(s))).toBe(true);
		expect(sqls.some((s) => /regra_ibscbs/.test(s))).toBe(true);
	});
	test('serviço inexistente avisa; transação sem tributos zera tudo e avisa', async () => {
		const r = await calcularServicos(ctxDe(), [{ servico: 99, quantidade: 1, valorUnitario: 10 }], { parametros });
		expect(r.avisos).toEqual(['Serviço 99 não encontrado: item 1 sem impostos']);
		const ctx = { ...ctxDe(), transacao: { ...ctxDe().transacao, calculaTributos: false } };
		const s = await calcularServicos(ctx, [{ servico: 39, quantidade: 1, valorUnitario: 100 }], { parametros, regras: new Map([[39, regrasServico()]]) });
		expect(s.avisos).toEqual(['A transação 19 não calcula tributos']);
		expect([s.itens[0].iss.valor, s.totais.irrf.valor, s.totais.inss.valor, s.totais.retencoes.total, s.totais.totalNota]).toEqual([0, 0, 0, 0, 100]);
		// Ponto 14 do fiscal: IBS/CBS pela regra do Map (100 × 0,9 % = 0,90; 100 × 0,1 % = 0,10)
		expect(s.itens[0].ibscbs).toMatchObject({ base: 100, cbs: { valor: 0.9 }, ibsEstadual: { valor: 0.1 } });
		expect(s.totais.ibscbs).toMatchObject({ cbs: 0.9 });
		// sem Map: busca só a regra de IBS/CBS (nem ISS, nem PIS/COFINS)
		banco.consultar.mockClear();
		await calcularServicos(ctx, [{ servico: 39, quantidade: 1, valorUnitario: 100 }], { parametros });
		const sqls = banco.consultar.mock.calls.map((c) => c[0]);
		expect(sqls.some((q) => /regra_ibscbs/.test(q))).toBe(true);
		expect(sqls.some((q) => /regras_issqn|regras_cofins/.test(q))).toBe(false);
	});
	test('lê IRRF, INSS e o custeio do banco quando não informados', async () => {
		banco.primeira.mockImplementation(async (sql) => {
			if (/IRRF, INSS/.test(sql)) return { IRRF: '1.50', INSS: '11.00' };
			if (/CUSTO_CORTESIA_SERV/.test(sql)) return { CUSTO_CORTESIA_SERV: 'S', CUSTO_GARANTIA_SERV: 'N', CUSTO_REPASSE_SERV: 'N' };
			return null;
		});
		const r = await calcularServicos(ctxDe(), [{ servico: 39, quantidade: 1, valorUnitario: 100, status: 'C', percentualServico: 100 }],
			{ regras: new Map([[39, regrasServico()]]) });
		// cortesia custeada entra: IRRF 100 × 1,5 % = 1,50; INSS 100 × 11 % = 11,00
		expect([r.itens[0].considerado, r.totais.irrf.valor, r.totais.inss.valor]).toEqual([true, 1.5, 11]);
	});
});

describe('total da nota com produtos e serviços', () => {
	test('produtos 1.180,00 (com PIS retido 16,50) + serviços 1.000 − ISS retido 50 = 2.113,50; IBS/CBS somados', () => {
		const servicos = servicoCalc.calcularTotaisServicos([servicoCalc.calcularServicoItem({ quantidade: 1, valorUnitario: 1000 }, regrasServico({ iss: { reter: true } }))], { ctx: ctxDe() });
		const produtos = { totalNota: 1180, pisRetido: 16.5, cofinsRetido: 0, ibscbs: { ...ibsCbsCalc.totalizar([]), cbs: 7.38, ibs: 0.82 } };
		const t = calcularTotalNota({ produtos, servicos });
		expect(t.retencoes).toMatchObject({ pisProdutos: 16.5, iss: 50, total: 66.5 });
		expect(t.total).toBe(2113.5);
		// CBS 7,38 + 8,55; IBS 0,82 + 0,95
		expect(t.ibscbs).toMatchObject({ cbs: 15.93, ibs: 1.77 });
	});
	test('só produtos: total = total dos produtos − PIS/COFINS retidos', () => {
		expect(calcularTotalNota({ produtos: { totalNota: 500, pisRetido: 3.25, cofinsRetido: 15 } }).total).toBe(481.75);
	});
});
