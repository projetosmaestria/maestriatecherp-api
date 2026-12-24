const vencimento = require('../../utils/vencimento');

describe('faixa do vencimento (chamado 52527)', () => {
	test('título novo: só de 2020 a 2099', () => {
		expect(vencimento.erro('0027-02-21')).toBe('O vencimento 21/02/0027 é inválido: o ano deve ser de 2020 a 2099.');
		expect(vencimento.erro('2019-12-31')).toMatch('31/12/2019');
		expect(vencimento.erro('2100-01-01')).toMatch('01/01/2100');
		expect(vencimento.erro('2020-01-01')).toBe('');
		expect(vencimento.erro('2099-12-31')).toBe('');
		expect(vencimento.erro('2027-02-21T00:00:00.000Z')).toBe('');
	});

	test('vencimento que já estava gravado continua aceito; trocado por outro fora da faixa, não', () => {
		expect(vencimento.erro('2018-05-10', '2018-05-10')).toBe('');
		expect(vencimento.erro('2018-05-10', new Date('2018-05-10T00:00:00Z'))).toBe('');
		expect(vencimento.erro('2018-05-10', ['2018-04-10', '2018-05-10'])).toBe('');
		expect(vencimento.erro('2018-05-11', '2018-05-10')).toMatch('11/05/2018');
		expect(vencimento.erro('2018-05-10', null)).toMatch('10/05/2018');
	});

	test('vazio fica para a tela conferir', () => {
		for (const v of ['', null, undefined, '0000-00-00']) expect(vencimento.erro(v)).toBe('');
	});
});

describe('regras que aceitavam o ano 0027', () => {
	test('planilha de serviços', () => {
		const { normalizarCabecalho } = require('../../services/vendas/planilha_servicos/regras');
		const corpo = { empresa: 1, cliente: 2, tipo_recebimento: 3 };
		expect(() => normalizarCabecalho({ ...corpo, vencimento: '0027-02-21' })).toThrow('21/02/0027');
		expect(normalizarCabecalho({ ...corpo, vencimento: '2027-02-21' }).vencimento).toBe('2027-02-21');
	});

	test('título da despesa do retrabalho', () => {
		const { montarTitulo } = require('../../services/ppcp/retrabalho_despesa');
		const despesa = { id: 1, descricao: 'Frete', valor: 10, situacao: 'P', fornecedor: 1, plano: 1, centro: 1, data: '2026-12-24', filial: 1, retrabalho: 1 };
		expect(montarTitulo({ ...despesa, vencimento: '0027-02-21' }).erros.join()).toMatch('21/02/0027');
		expect(montarTitulo({ ...despesa, vencimento: '2027-02-21' }).erros).toEqual([]);
	});
});
