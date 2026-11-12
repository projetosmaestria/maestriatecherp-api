/*
 * Testes da base do serviço de tributação (services/fiscal/tributacao): arredondamento, códigos da NF-e e cabeçalho
 * fiscal (inversão origem × destino). Sem banco. Rodar: npx jest test/fiscal
 */
const numero = require('../../services/fiscal/tributacao/numero');
const codigos = require('../../services/fiscal/tributacao/codigos');
const { montarCabecalho } = require('../../services/fiscal/tributacao/contexto');

describe('arredondamento', () => {
	test.each([
		[1.005, 2, 1.01], [-1.005, 2, -1.01], [0.285, 2, 0.29], [2.675, 2, 2.68], [1.0049999, 2, 1],
		[123.4550, 2, 123.46], [0.125, 2, 0.13], [10.12345, 4, 10.1235], [0, 2, 0], [-0.004, 2, 0],
	])('arred(%d, %i) = %d', (v, c, esperado) => {
		expect(numero.arred(v, c)).toBe(esperado);
	});
	test('truncar não arredonda e respeita o erro binário', () => {
		expect(numero.truncar(1.239, 2)).toBe(1.23);
		expect(numero.truncar(0.29, 2)).toBe(0.29); // 0,29 × 100 = 28,999999999999996 em binário
		expect(numero.truncar(-1.239, 2)).toBe(-1.23);
	});
	test('num aceita texto com vírgula e valores inválidos', () => {
		expect(numero.num('1.234,56')).toBe(1234.56);
		expect(numero.num('12.5')).toBe(12.5);
		expect(numero.num(null)).toBe(0);
		expect(numero.num('abc')).toBe(0);
	});
	test('imposto = base × alíquota arredondado', () => {
		expect(numero.imposto(100.05, 18)).toBe(18.01);
		expect(numero.naoNegativo(-3)).toBe(0);
		expect(numero.somar([0.1, 0.2])).toBe(0.3);
	});
});

describe('códigos da NF-e', () => {
	test('presença: índice 6 do desktop é o 9 da NF-e', () => {
		expect(codigos.presencaDoIndice(6)).toBe(9);
		expect(codigos.presencaDoIndice(1)).toBe(1);
		expect(codigos.presencaDoIndice(-1)).toBeNull();
		expect(codigos.indiceDaPresenca(9)).toBe(6);
	});
	test('frete: letra S é o 9 (sem frete)', () => {
		expect(codigos.freteDaLetra('S')).toBe(9);
		expect(codigos.freteDaLetra('c')).toBe(0);
		expect(codigos.letraDoFrete(9)).toBe('S');
		expect(codigos.freteDaLetra('')).toBeNull();
	});
	test('4 % só pela origem: 1, 2, 3 e 8', () => {
		expect(['0', '1', '2', '3', '4', '5', '6', '7', '8'].filter(codigos.origemQuatroPorCento)).toEqual(['1', '2', '3', '8']);
	});
});

const EMPRESA = { FILIAL: 1, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'I', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 3550308, INDICADOR_PRESENCA: 0, FRETE: 'C', TIPO_DESC_TRIBUT: 'E', REGIME_TRIBUT_SERVICO: 'N' };
const CLIENTE = { CODIGO: 10, ESTADO: 'MG', SUFRAMA: '', ATIV_EMPR: 'O', REGIME_TRIBUT: 'S', CONTRIB: 'N', FIS_JUR: 'F', COD_CIDADE_IBGE: 3106200, CONSUMIDOR_FINAL: 'S', INDICADOR_PRESENCA: -1, FRETE: 'F' };
const FORNECEDOR = { CODIGO: 20, ESTADO: 'PR', SUFRAMA: '', ATIV_EMPR: 'D', REGIME_TRIBUT: 'N', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 4106902, PARA_CONSUMO: 'N' };
const transacao = (TIPO, ENT_SAI) => ({ ID: 5, CODIGO: 50, TIPO, ENT_SAI, CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N' });

describe('cabeçalho fiscal', () => {
	test('venda: empresa → cliente, consumidor final do cadastro, frete do cliente', () => {
		const c = montarCabecalho({ empresa: EMPRESA, parceiro: CLIENTE, tipoParceiro: 'C', transacao: transacao('V', 'S') });
		expect(c.invertida).toBe(false);
		expect([c.origem.uf, c.destino.uf]).toEqual(['SP', 'MG']);
		expect(c.consumidorFinal).toBe('S');
		expect(c.presenca).toBe(0); // cliente com −1 usa o da empresa
		expect(c.frete).toBe(1); // F = FOB
		expect(c.interestadual).toBe(true);
	});
	test('compra: fornecedor → empresa', () => {
		const c = montarCabecalho({ empresa: EMPRESA, parceiro: FORNECEDOR, tipoParceiro: 'F', transacao: transacao('C', 'E') });
		expect(c.invertida).toBe(true);
		expect([c.origem.uf, c.destino.uf]).toEqual(['PR', 'SP']);
		expect(c.origem.regime).toBe('N');
	});
	test('devolução de venda (entrada) repete o sentido da venda', () => {
		const c = montarCabecalho({ empresa: EMPRESA, parceiro: CLIENTE, tipoParceiro: 'C', transacao: transacao('D', 'E') });
		expect(c.invertida).toBe(false);
		expect([c.origem.uf, c.destino.uf]).toEqual(['SP', 'MG']);
	});
	test('devolução de compra (saída) inverte, salvo OS 783', () => {
		const normal = montarCabecalho({ empresa: EMPRESA, parceiro: FORNECEDOR, tipoParceiro: 'F', transacao: transacao('D', 'S') });
		expect(normal.invertida).toBe(true);
		const os783 = montarCabecalho({ empresa: { ...EMPRESA, REGIME_TRIBUT: 'S' }, parceiro: FORNECEDOR, tipoParceiro: 'F', transacao: transacao('D', 'S') });
		expect(os783.os783).toBe(true);
		expect(os783.invertida).toBe(false);
		expect(os783.origem.uf).toBe('SP');
	});
	test('entrada de cliente: origem é o cliente, com o regime do cliente; consumidor final NÃO', () => {
		const c = montarCabecalho({ empresa: EMPRESA, parceiro: CLIENTE, tipoParceiro: 'C', transacao: transacao('O', 'E') });
		expect(c.origem.uf).toBe('MG');
		expect(c.origem.regime).toBe('S');
		expect(c.consumidorFinal).toBe('N');
	});
	test('consumidor final presencial sem frete vira operação interna', () => {
		const c = montarCabecalho({ empresa: EMPRESA, parceiro: CLIENTE, tipoParceiro: 'C', transacao: transacao('V', 'S'), presenca: 1, frete: 9 });
		expect(c.presencialSemFrete).toBe(true);
		expect(c.ufDestinoEfetiva).toBe('SP');
		expect(c.destino.uf).toBe('MG');
	});
	test('informado pela tela vale sobre o cadastro; conhecimento de transporte é FOB', () => {
		const c = montarCabecalho({ empresa: EMPRESA, parceiro: CLIENTE, tipoParceiro: 'C', transacao: transacao('V', 'S'), consumidorFinal: 'N', presenca: 2, frete: 0 });
		expect([c.consumidorFinal, c.presenca, c.frete]).toEqual(['N', 2, 0]);
		const h = montarCabecalho({ empresa: EMPRESA, parceiro: FORNECEDOR, tipoParceiro: 'F', transacao: transacao('H', 'E'), frete: 0 });
		expect(h.frete).toBe(1);
	});
	test('importação e exportação', () => {
		const imp = montarCabecalho({ empresa: EMPRESA, parceiro: { ...FORNECEDOR, ESTADO: 'EX' }, tipoParceiro: 'F', transacao: transacao('C', 'E') });
		expect(imp.importacao).toBe(true);
		const exp = montarCabecalho({ empresa: EMPRESA, parceiro: { ...CLIENTE, ESTADO: 'EX' }, tipoParceiro: 'C', transacao: transacao('V', 'S') });
		expect(exp.exportacao).toBe(true);
	});
});
