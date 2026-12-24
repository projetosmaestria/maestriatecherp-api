/*
 * Valor aproximado dos tributos (Tabela IBPT) na NF-e e na NFC-e do SAX Web (services/fiscal/sysnf/ibpt_nota.js e nfe_payload.js):
 * alíquota pela origem, EX da TIPI, truncamento, NCM fora da tabela, transação que não é venda e os textos das observações.
 * Rodar: npx jest test/fiscal/sysnf_ibpt_nota.test
 */
const ibpt = require('../../services/fiscal/sysnf/ibpt_nota');
const p = require('../../services/fiscal/sysnf/nfe_payload');

const LINHAS = [
	{ CODIGO: 22021000, EX: 0, ALIQNAC: 13.45, ALIQIMP: 20.5 },
	{ CODIGO: 22021000, EX: 1, ALIQNAC: 4.2, ALIQIMP: 6 },
	{ CODIGO: 1012100, EX: 0, ALIQNAC: 10, ALIQIMP: 12 },
];
const item = (extra = {}) => ({
	PRODUTO: 55, DESCRICAO: 'REFRIGERANTE', NCM: '2202.10.00', EX: '00', ORIGEM: '0', CFOP: '5.102', UNIDADE: 'UN', QUANTIDADE: 1, FATOR_QTDE: 1, VALOR_UNITARIO: 1000,
	VALOR_DESCONTO: 0, TOTAL: 1000, CST: '000', ALIQ_ICMS: 18, T_BASE_ICMS: 1000, T_VALOR_ICMS: 180, CST_PIS: '01', ALIQ_PIS: 1.65, T_BASE_PIS: 1000, T_VALOR_PIS: 16.5,
	CST_COFINS: '01', ALIQ_COFINS: 7.6, T_BASE_COFINS: 1000, T_VALOR_COFINS: 76, ...extra,
});
const dados = ({ empresa = {}, nf = {}, consumidor = 'N', ...extra } = {}) => ({
	modelo: '55', crt: '3', serieNumero: '1', param: {},
	empresa: { CNPJ: '11222333000181', ESTADO: 'PR', TIPO_DESC_TRIBUT: 'E', IMPRIMIR_IBPT_PESSOA: 'A', IMPRIMIR_IBPT_CONSUMIDOR_FINAL: 'N', IMPRIMIR_IBPT_ZERADO: 'N', ...empresa },
	nf: { NUMERO_NF: 1, TIPO_TRANSACAO: 'V', NATUREZA: 'VENDA', OBSERVACOES: 'Pedido 10', ...nf },
	destinatario: { documento: '11222333000181', nome: 'CLIENTE', uf: 'PR', consumidor_final: consumidor },
	itens: [item()], ibpt: LINHAS, pagamentos: [], duplicatas: [], ...extra,
});
const corpo = (d) => p.montarCorpo(d).corpo;
const tributos = (d) => corpo(d).itens.map((i) => i.tributos.total_tributos);

describe('valor do item', () => {
	test('nacional nas origens 0, 3, 4 e 5; importados nas demais', () => {
		for (const o of ['0', '3', '4', '5', '', null]) expect(tributos(dados({ itens: [item({ ORIGEM: o })] }))).toEqual([134.5]);
		for (const o of ['1', '2', '6', '7', '8']) expect(tributos(dados({ itens: [item({ ORIGEM: o })] }))).toEqual([205]);
	});
	test('usa a linha do EX da TIPI e o NCM com zero à esquerda', () => {
		expect(tributos(dados({ itens: [item({ EX: '01' }), item({ NCM: '0101.21.00' })] }))).toEqual([42, 100]);
	});
	test('trunca em centavos, sem erro do ponto flutuante', () => {
		expect(ibpt.truncado(9.99, 13.45)).toBe(1.34); // 1,343655
		expect(ibpt.truncado(19.99, 10)).toBe(1.99); // 1,999
		expect(ibpt.truncado(100, 1.15)).toBe(1.15); // 100 * 1,15 = 114,99999999999999
	});
	test('NCM fora da tabela: soma dos impostos do item', () => {
		expect(tributos(dados({ ibpt: [] }))).toEqual([272.5]);
		expect(tributos(dados({ ibpt: undefined }))).toEqual([272.5]);
	});
	test('transação que não é venda: zero e sem texto', () => {
		const d = dados({ nf: { TIPO_TRANSACAO: 'D' }, referencias: ['1'] });
		expect(tributos(d)).toEqual([0]);
		expect(corpo(d).informacoes_complementares).toBe('Pedido 10');
	});
	test('NFC-e também usa a tabela, sem informações complementares', () => {
		const c = corpo(dados({ modelo: '65' }));
		expect(c.itens[0].tributos.total_tributos).toBe(134.5);
		expect(c.informacoes_complementares).toBeUndefined();
	});
});

describe('observações da NF-e', () => {
	const texto = (d) => corpo(d).informacoes_complementares;
	test('total com o percentual e a fonte', () => {
		expect(texto(dados())).toBe('Pedido 10 | Valor aproximado total dos tributos R$134,50 (13,45%) Fonte IBPT.');
	});
	test('milhar no padrão brasileiro', () => {
		expect(texto(dados({ itens: [item({ VALOR_UNITARIO: 20000, TOTAL: 20000 })] }))).toContain('R$2.690,00 (13,45%)');
	});
	test('NCM fora da tabela: sem a fonte e com o PIS e a COFINS', () => {
		expect(texto(dados({ ibpt: [] }))).toBe('Pedido 10 | Valor aproximado total dos tributos R$272,50 (27,25%) Total PIS R$16,50 Total COFINS R$76,00');
	});
	test('só consumidor final: depende do cadastro do cliente', () => {
		const empresa = { IMPRIMIR_IBPT_CONSUMIDOR_FINAL: 'S' };
		expect(texto(dados({ empresa }))).toBe('Pedido 10');
		expect(texto(dados({ empresa, consumidor: 'S' }))).toContain('Fonte IBPT.');
	});
	test('total zerado prevalece, e o valor continua no item', () => {
		const d = dados({ empresa: { IMPRIMIR_IBPT_ZERADO: 'S', IMPRIMIR_IBPT_CONSUMIDOR_FINAL: 'S' } });
		expect(texto(d)).toBe('Pedido 10 | Valor aproximado total dos tributos R$ 0,00');
		expect(tributos(d)).toEqual([134.5]);
	});
});

test('códigos de NCM da nota, sem repetição e sem vazios', () => {
	expect(ibpt.codigos([item(), item(), item({ NCM: '0101.21.00' }), item({ NCM: '' }), item({ NCM: null })])).toEqual([22021000, 1012100]);
});
