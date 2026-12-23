/*
 * IBS/CBS digitado (services/fiscal/tributacao/ibscbs_digitado.js) e o efeito no cálculo do serviço, com o banco
 * simulado. Rodar: npx jest test/fiscal/ibscbs_digitado
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
const mockSituacoes = [
	{ ID: '000', DESCRICAO: 'Tributação integral', REGIME_TRIBUTACAO: 'TRIBUTACAO_PADRAO' }, { ID: '410', DESCRICAO: 'Imunidade', REGIME_TRIBUTACAO: 'NENHUM' },
	{ ID: '550', DESCRICAO: 'Suspensão', REGIME_TRIBUTACAO: 'TRIBUTACAO_PADRAO' }, { ID: '999', DESCRICAO: 'Fora da coluna', REGIME_TRIBUTACAO: '' },
];
const mockClasses = [
	{ ID: 1, CST: '000', CODIGO: '000001', DESCRICAO: 'Integral', TRIBUTACAO_REGULAR: 'OPCIONAL' }, { ID: 2, CST: '410', CODIGO: '410001', DESCRICAO: 'Bonificação', TRIBUTACAO_REGULAR: 'OPCIONAL' },
	{ ID: 3, CST: '550', CODIGO: '550001', DESCRICAO: 'Exportação', TRIBUTACAO_REGULAR: 'OBRIGATORIO' }, { ID: 4, CST: '000', CODIGO: '000009', DESCRICAO: 'Vencida', FIM: '2020-01-01' },
];
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => 'teste_publico', PRI: () => 'teste_principal', FIN: () => 'teste_financeiro', primeira: jest.fn(async () => null),
	consultar: jest.fn(async (sql) => (sql.includes('situacao_tributaria') ? mockSituacoes : sql.includes('classificacao_tributaria') ? mockClasses : [{ CODIGO: 9, DESCRICAO: 'INSTALACAO', GRUPO: 1 }])),
}));
const ib = require('../../services/fiscal/tributacao/ibscbs_digitado');
const { servicoDigitado } = require('../../services/fiscal/tributacao/digitados');
const { calcularServicos } = require('../../services/fiscal/tributacao/servicos');
const { calcularIbsCbs } = require('../../services/fiscal/tributacao/calculo/ibscbs');
const { validarItens } = require('../../services/fiscal/tributacao/calcular');
const { linhaIbsCbs } = require('../../services/vendas/pedido_impostos');

const certo = (x = {}) => ({ cst: '000', classificacao: '000001', ibs_estadual: { aliquota: '0,1' }, ibs_municipal: {}, cbs: { aliquota: 0.9, reducao: 50 }, ...x });
const completo = async (x) => { const { digitado } = ib.ler(certo(x)); const erros = await ib.completar([{ digitado, rotulo: 'Item 1' }]); return { digitado, erros }; };

describe('leitura', () => {
	test('nada digitado: null, sem erro', () => {
		expect(ib.ler(undefined)).toEqual({ digitado: null, erros: [] });
		expect(ib.ler(null)).toEqual({ digitado: null, erros: [] });
	});
	test('vira a regra 0, com vírgula decimal e sem devolução', () => {
		const { digitado, erros } = ib.ler(certo());
		expect(erros).toEqual([]);
		expect(digitado).toMatchObject({ regraId: 0, situacaoTributaria: '000', classificacaoTributariaCodigo: '000001', aliquotaIbsEstadual: 0.1, aliquotaCbs: 0.9, reducaoAliquotaCbs: 50, devolucaoCbs: 'N' });
	});
	test.each([
		['lista no lugar do objeto', [], /inválido/], ['CST fora da coluna', certo({ cst: '999' }), /999 não é aceito/], ['sem CST', certo({ cst: '' }), /escolha o CST/],
		['sem classificação', certo({ classificacao: '1' }), /classificação tributária/], ['alíquota acima de 100', certo({ cbs: { aliquota: 101 } }), /alíquota do CBS inválida/],
		['alíquota negativa', certo({ cbs: { aliquota: -1 } }), /inválida/], ['mais de 2 casas', certo({ cbs: { aliquota: 0.123 } }), /mais de 2 casas/],
		['regular com CST que não vale', certo({ regular: { cst: '221', classificacao: '000001' } }), /tributação regular/],
	])('%s é recusado', (_, v, erro) => {
		const r = ib.ler(v, 'Item 2');
		expect(r.digitado).toBeNull();
		expect(r.erros.join(' ')).toMatch(erro);
		expect(r.erros[0]).toMatch(/^Item 2: /);
	});
	test('o produto do POST /fiscal/impostos é conferido junto com os outros campos', () => {
		expect(validarItens([{ produto: 1, quantidade: 1, valor_unitario: 1, ibscbs: { cst: 'x' } }], 'Produto', 'produto')).toHaveLength(2);
	});
});

describe('tabelas', () => {
	test('preenche o regime e o código da classificação', async () => {
		const { digitado, erros } = await completo();
		expect(erros).toEqual([]);
		expect(digitado).toMatchObject({ regimeTributacao: 'TRIBUTACAO_PADRAO', classificacaoTributariaId: 1 });
	});
	test('classificação de outro CST, inexistente e a que exige a tributação regular', async () => {
		expect((await completo({ classificacao: '410001' })).erros.join()).toMatch(/não é do CST 000/);
		expect((await completo({ classificacao: '123456' })).erros.join()).toMatch(/não existe/);
		expect((await completo({ cst: '550', classificacao: '550001' })).erros.join()).toMatch(/exige a tributação regular/);
		expect((await completo({ cst: '550', classificacao: '550001', regular: { cst: '000', classificacao: '000001', cbs: 0.9 } })).erros).toEqual([]);
	});
	test('as opções da tela não trazem CST que a coluna não aceita nem classificação vencida', async () => {
		const o = await ib.opcoes();
		expect(o.csts.map((c) => c.cst)).toEqual(['000', '410', '550']);
		expect(o.classificacoes.map((c) => c.codigo)).toEqual(['000001', '410001', '550001']);
		expect(o.classificacoes[2].exige_regular).toBe(true);
	});
});

describe('cálculo', () => {
	test('usa as alíquotas digitadas e grava sem código de regra', async () => {
		const { digitado } = await completo();
		const r = calcularIbsCbs({ base: 1000, regra: digitado });
		expect([r.ibsEstadual.valor, r.cbs.aliquotaEfetiva, r.cbs.valor]).toEqual([1, 0.45, 4.5]);
		expect(linhaIbsCbs(r)).toMatchObject({ REGRA_IBSCBS_ID: null, SITUACAO_TRIBUTARIA_IBSCBS: '000', CLASSIFICACAO_TRIBUTARIA_IBSCBS: '000001', VALOR_CBS: 4.5 });
	});
	test('CST sem tributação: base zero', async () => {
		const { digitado } = await completo({ cst: '410', classificacao: '410001' });
		expect(calcularIbsCbs({ base: 1000, regra: digitado })).toMatchObject({ base: 0, cst: '410' });
	});
	test.each([[true], [false]])('serviço: vale no lugar da regra, com a transação calculando tributos ou não (%s)', async (calculaTributos) => {
		const { digitados } = servicoDigitado({ ibscbs: certo() });
		await ib.completar([{ digitado: digitados.ibscbs, rotulo: 'Serviço 1' }]);
		const vazia = { cfop: {}, issqn: {}, cofins: {}, contribuicao: {}, ibscbs: { regraId: 7, situacaoTributaria: '000', aliquotaCbs: 9 } };
		const r = await calcularServicos({ transacao: { codigo: 1, calculaTributos, entSai: 'E' }, origem: {}, destino: {} },
			[{ servico: 9, quantidade: 1, valor_unitario: 1000, tributosDigitados: digitados }],
			{ regras: new Map([[9, vazia]]), parametros: { aliquotaIrrf: 0, aliquotaInss: 0, custeio: {} } });
		expect(r.itens[0].ibscbs).toMatchObject({ regraId: 0, cst: '000' });
		expect(r.itens[0].ibscbs.cbs.valor).toBe(4.5);
	});
});
