/*
 * "Mais ações" de Cadastros > Produtos (28/11/2026), sem banco: estoque por unidade e quantidade possível de produção
 * (utils/produto_estoque_calculo.js) e o preço da tabela numa unidade (services/precos/venda.js precoNaUnidade).
 * Rodar: npx jest test/compra/produto_unidades_engenharia
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const { estoquePorUnidade, possivelProducao } = require('../../utils/produto_estoque_calculo');
const { precoNaUnidade } = require('../../services/precos/venda');

describe('Distribuição por unidade: estoque', () => {
	test('estoque base dividido pelo fator de cada unidade', () => {
		const r = estoquePorUnidade(120, [{ sigla: 'UN', fator_qtde: 1 }, { sigla: 'CX', fator_qtde: 12 }, { sigla: 'PCT', fator_qtde: 0.5 }]);
		expect(r.map((u) => u.estoque)).toEqual([120, 10, 240]);
	});
	test('fator zero ou vazio vale 1; dízima em 7 casas', () => {
		const r = estoquePorUnidade(10, [{ fator_qtde: 0 }, { fator_qtde: null }, { fator_qtde: 3 }]);
		expect(r.map((u) => u.fator_qtde)).toEqual([1, 1, 3]);
		expect(r[2].estoque).toBe(3.3333333);
	});
	test('estoque negativo continua negativo', () => {
		expect(estoquePorUnidade(-24, [{ fator_qtde: 12 }])[0].estoque).toBe(-2);
	});
	test('sem unidades', () => {
		expect(estoquePorUnidade(5, null)).toEqual([]);
	});
});

describe('Estoque de engenharia: quantidade possível de produção', () => {
	test('a menor quantidade entre os componentes, parte inteira', () => {
		const r = possivelProducao([
			{ quantidade: 2, estoque: 21 }, // 10
			{ quantidade: 0.5, estoque: 3 }, // 6
			{ quantidade: 1, estoque: 100 }, // 100
		]);
		expect(r.componentes.map((c) => c.possivel)).toEqual([10, 6, 100]);
		expect(r.possivel).toBe(6);
		expect(r.limitante).toBe(1);
	});
	test('estoque igual ao consumo já permite 1 (o desktop exigia maior)', () => {
		expect(possivelProducao([{ quantidade: 4, estoque: 4 }]).possivel).toBe(1);
	});
	test('a perda entra no consumo', () => {
		const r = possivelProducao([{ quantidade: 1, perda: 0.25, estoque: 10 }]);
		expect(r.componentes[0].consumo).toBe(1.25);
		expect(r.possivel).toBe(8);
	});
	test('estoque zerado ou negativo dá zero', () => {
		expect(possivelProducao([{ quantidade: 1, estoque: 5 }, { quantidade: 1, estoque: -3 }]).possivel).toBe(0);
	});
	test('componente sem consumo não limita; sem componentes, null', () => {
		const r = possivelProducao([{ quantidade: 0, estoque: 0 }, { quantidade: 3, estoque: 9 }]);
		expect(r.componentes[0].possivel).toBeNull();
		expect(r.possivel).toBe(3);
		expect(possivelProducao([]).possivel).toBeNull();
	});
	test('arredondamento de ponto flutuante não perde uma unidade (0,3 × 10 = 3)', () => {
		expect(possivelProducao([{ quantidade: 0.1, estoque: 0.3 }]).possivel).toBe(3);
	});
});

describe('Preço da tabela numa unidade (serviço único de preços)', () => {
	const hoje = '2026-11-28';
	test('preço × fator de valor da unidade', () => {
		expect(precoNaUnidade({ preco: 2.5 }, { fatorVal: 12, hoje })).toEqual({ sem_preco: false, preco: 30, promocao: null, validade_promocao: '' });
	});
	test('produto indexado leva o índice; não indexado ignora', () => {
		expect(precoNaUnidade({ preco: 10 }, { indexado: true, indice: 5.5, fatorVal: 1, hoje }).preco).toBe(55);
		expect(precoNaUnidade({ preco: 10 }, { indexado: false, indice: 5.5, fatorVal: 1, hoje }).preco).toBe(10);
	});
	test('promoção só marcada e em dia', () => {
		const em = precoNaUnidade({ preco: 10, promocao: 8, promocionalMarcado: 'S', validProm: '2026-12-31' }, { fatorVal: 2, hoje });
		expect(em.promocao).toBe(16);
		expect(em.validade_promocao).toBe('2026-12-31');
		expect(precoNaUnidade({ preco: 10, promocao: 8, promocionalMarcado: 'S', validProm: '2026-01-01' }, { hoje }).promocao).toBeNull();
		expect(precoNaUnidade({ preco: 10, promocao: 8, promocionalMarcado: 'N' }, { hoje }).promocao).toBeNull();
		expect(precoNaUnidade({ preco: 10, promocao: 8, promocionalMarcado: 'S', validProm: '1899-12-30' }, { hoje }).validade_promocao).toBe('');
	});
	test('sem linha na tabela ou preço zerado', () => {
		expect(precoNaUnidade(null, { hoje }).sem_preco).toBe(true);
		expect(precoNaUnidade({ preco: 0, promocao: 0 }, { hoje }).sem_preco).toBe(true);
	});
	test('casas decimais da empresa', () => {
		expect(precoNaUnidade({ preco: 1.23456 }, { fatorVal: 1, hoje, casas: 4 }).preco).toBe(1.2346);
		expect(precoNaUnidade({ preco: 1.23456 }, { fatorVal: 1, hoje }).preco).toBe(1.23);
	});
});
