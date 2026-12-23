/*
 * Impostos digitados no serviço (services/fiscal/tributacao/digitados.js: servicoDigitado e regrasDoServico) e o efeito
 * no cálculo dos serviços, com o banco simulado. Rodar: npx jest test/fiscal/servico_digitado
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => 'teste_publico', PRI: () => 'teste_principal', FIN: () => 'teste_financeiro',
	consultar: jest.fn(async () => [{ CODIGO: 9, DESCRICAO: 'INSTALACAO', GRUPO: 1 }]), primeira: jest.fn(async () => null),
}));
const { servicoDigitado, regrasDoServico } = require('../../services/fiscal/tributacao/digitados');
const { calcularServicos } = require('../../services/fiscal/tributacao/servicos');
const regraIssqn = require('../../services/fiscal/tributacao/regras/issqn');
const regraCofins = require('../../services/fiscal/tributacao/regras/cofins');
const regraContrib = require('../../services/fiscal/tributacao/regras/contribuicao_previdenciaria');
const regraIbsCbs = require('../../services/fiscal/tributacao/regras/ibscbs');

const regras = () => ({
	cfop: { regraId: 30, cfop: '5933' },
	issqn: { ...regraIssqn.semRegra(), regraId: 2, aliquota: 5, itemListaServico: 71, tributacaoMunicipioId: 8 },
	cofins: { ...regraCofins.semRegra(), regraId: 11, cstPis: '01', cstCofins: '01', aliquotaPis: 0.65, aliquotaCofins: 3, aliquotaCsll: 1, valorMinimoRetencao: 10 },
	contribuicao: regraContrib.semRegra(), ibscbs: { ...regraIbsCbs.SEM_REGRA },
});
const calcular = (tributos, r = regras()) => calcularServicos(
	{ transacao: { codigo: 1, calculaTributos: true, entSai: 'S' }, origem: {}, destino: {} },
	[{ servico: 9, quantidade: 1, valor_unitario: 1000, ...(tributos ? { tributosDigitados: servicoDigitado(tributos).digitados } : {}) }],
	{ regras: new Map([[9, r]]), parametros: { aliquotaIrrf: 0, aliquotaInss: 0, custeio: {} } },
);

describe('servicoDigitado', () => {
	test('nada digitado: null, sem erro', () => {
		expect(servicoDigitado(undefined)).toEqual({ digitados: null, erros: [] });
		expect(servicoDigitado({})).toEqual({ digitados: null, erros: [] });
	});
	test('grupos independentes, vírgula decimal e CST padrão 99', () => {
		const { digitados: d, erros } = servicoDigitado({ pis_cofins: { aliquota_pis: '0,65', reter: 'S' } });
		expect(erros).toEqual([]);
		expect(d.iss).toBeNull();
		expect(d.cofins).toMatchObject({ cstPis: '99', aliquotaPis: 0.65, reterValor: true, totalizaEmCsll: false });
	});
	test.each([
		[{ iss: { aliquota: 101 } }, /0 a 100/], [{ iss: { aliquota: -1 } }, /0 a 100/], [{ iss: { aliquota: 2.555 } }, /2 casas/],
		[{ iss: { aliquota: 0, reter: 'S' } }, /informe a alíquota/], [{ pis_cofins: { cst_pis: 'A1' } }, /CST/], [{ iss: 5 }, /objeto/], [[], /objeto/],
	])('recusa %j', (t, msg) => {
		const r = servicoDigitado(t, 'Serviço 1');
		expect(r.digitados).toBeNull();
		expect(r.erros.join(' ')).toMatch(msg);
	});
	test('a regra guardada em cache não é alterada', () => {
		const r = regras();
		regrasDoServico(r, servicoDigitado({ iss: { aliquota: 2 } }).digitados);
		expect(r.issqn).toMatchObject({ regraId: 2, aliquota: 5 });
	});
});

describe('cálculo com impostos digitados', () => {
	test('sem digitar: ISS 5 % de 1.000 = 50, pela regra', async () => {
		const r = await calcular(null);
		expect(r.itens[0].iss).toMatchObject({ regraId: 2, valor: 50, retido: 0 });
	});
	test('ISS 2 % sobre 40 % de 1.000 = 8, retido; regra 0, item da lista e município mantidos; PIS/COFINS pela regra', async () => {
		const r = await calcular({ iss: { aliquota: 2, reter: 'S', percentual_base: 40 } });
		expect(r.itens[0].iss).toMatchObject({ regraId: 0, base: 400, valor: 8, retido: 8 });
		expect(r.itens[0].pisCofins.regraId).toBe(11);
		expect(r.totais.issCabecalho).toMatchObject({ itemListaServico: 71, tributacaoMunicipioId: 8 });
	});
	test('PIS/COFINS/CSLL retidos: 6,50 + 30 + 10 saem do total; ISS pela regra', async () => {
		const r = await calcular({ pis_cofins: { cst_pis: '01', aliquota_pis: 0.65, cst_cofins: '01', aliquota_cofins: 3, aliquota_csll: 1, reter: 'S' } });
		expect(r.itens[0].iss.regraId).toBe(2);
		expect(r.totais.retencoes).toMatchObject({ pis: 6.5, cofins: 30, csll: 10 });
		expect(r.totais.totalNota).toBe(953.5);
	});
});
