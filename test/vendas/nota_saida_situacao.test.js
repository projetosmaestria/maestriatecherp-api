/*
 * Situação do item na nota de saída manual (23/12/2026), sem banco: cortesia, garantia e repasse direto com o valor, o estoque
 * e a comissão que a transação manda; rateio do desconto sem cair em item zerado; textos do log e contagem das comissões.
 * Rodar: npx jest test/vendas/nota_saida_situacao
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), define: jest.fn(() => ({})) }));

const regras = require('../../services/vendas/nota_saida/regras');
const { entradaDoCalculo } = require('../../services/vendas/nota_saida/previa');

const tr = { CUSTO_CORTESIA_PROD: 'N', MOV_ESTOQUE_CORTESIA_PROD: 'S', COMIS_CORTESIA_PROD: 'N', CUSTO_REPASSE_PROD: 'S', MOV_ESTOQUE_REPASSE_PROD: 'N', COMIS_REPASSE_PROD: 'S', CUSTO_GARANTIA_SERV: 'S' };

describe('situação do item', () => {
	test('corpo: padrão aprovado, aceita minúscula, a desconhecida chega à conferência', () => {
		const n = regras.normalizar({ produtos: [{ produto: 1 }, { produto: 2, situacao: 'c' }, { produto: 3, situacao: 'X' }], servicos: [{ servico: 4, situacao: 'G' }, { servico: 5 }] });
		expect(n.produtos.map((p) => p.situacao)).toEqual(['A', 'C', 'X']);
		expect(n.servicos.map((s) => s.situacao)).toEqual(['G', 'A']);
		expect(regras.SITUACOES.X).toBeUndefined();
	});
	test('a regra vem da transação; aprovado sempre cobra, movimenta e comissiona', () => {
		expect(regras.regraSituacao(tr, 'A', 'P')).toEqual({ cobra: true, estoque: true, comissao: true });
		expect(regras.regraSituacao(tr, 'C', 'P')).toEqual({ cobra: false, estoque: true, comissao: false });
		expect(regras.regraSituacao(tr, 'D', 'P')).toEqual({ cobra: true, estoque: false, comissao: true });
		expect(regras.regraSituacao(tr, 'G', 'S')).toEqual({ cobra: true, estoque: false, comissao: false });
		expect(regras.regraSituacao(null, 'C', 'P')).toEqual({ cobra: false, estoque: false, comissao: false });
		expect(regras.situacoesDaTransacao(tr).produtos.D.cobra).toBe(true);
	});
	test('sem cobrança, unitário e desconto zeram; cobrado, ficam', () => {
		const item = { unitario: 10, desconto: 1, quantidade: 2 };
		expect(regras.aplicarSituacao(tr, { ...item, situacao: 'C' }, 'P')).toMatchObject({ unitario: 0, desconto: 0, quantidade: 2 });
		expect(regras.aplicarSituacao(tr, { ...item, situacao: 'D' }, 'P')).toMatchObject({ unitario: 10, desconto: 1 });
	});
	test('desconto geral: a sobra dos centavos vai para o último item com valor', () => {
		expect(regras.ratearDesconto(10, [10, 10, 10, 0])).toEqual([3.33, 3.33, 3.34, 0]);
		expect(regras.ratearDesconto(10, [0, 10, 0, 20])).toEqual([0, 3.33, 0, 6.67]);
		expect(regras.ratearDesconto(10, [0, 0])).toEqual([0, 0]);
	});
	test('cálculo da prévia recebe a situação do serviço, a mesma que é gravada', () => {
		const c = {
			n: regras.normalizar({ filial: 1, destinatario: { tipo: 'C', codigo: 1 } }), tr: { CODIGO: 5 }, dataEmissao: '2026-12-23', produtos: [],
			servicos: [{ servico: 4, quantidade: 1, unitario: 50, desconto: 0, situacao: 'G' }],
		};
		expect(entradaDoCalculo(c).entrada.servicos[0].status).toBe('G');
	});
	test('log descreve só o que não é aprovado', () => {
		expect(regras.descreverSituacoes([{ numero: 1, situacao: 'A' }, { numero: 2, situacao: 'C' }], [{ numero: 1, situacao: 'D' }])).toBe('Item 2: Cortesia | Serviço 1: Repasse direto');
		expect(regras.descreverSituacoes([{ numero: 1, situacao: 'A' }], [])).toBe('');
	});
	test('comissões geradas: conta as com base; nota sem comissão dá zero', () => {
		expect(regras.contarComissoes({ notas: [{ situacao: 'gerada', pagamentos: [{ base: 100 }, { base: 0 }, { base: 50 }] }] })).toBe(2);
		expect(regras.contarComissoes({ notas: [{ situacao: 'sem_comissao' }] })).toBe(0);
		expect(regras.contarComissoes(null)).toBe(0);
	});
});
