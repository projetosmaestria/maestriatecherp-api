/*
 * Testes do Acerto de Venda Ambulante (services/vendas/acerto_ambulante), sem banco: filtros, cálculo do desktop
 * (contagem, quantidade vendida, total, totais automáticos ou digitados e saldo final), conferências e o que cada
 * situação permite. A gravação foi testada no banco real. Rodar: npx jest test/vendas/acerto_ambulante
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/acerto_ambulante/regras');
const catalogo = require('../../services/vendas/acerto_ambulante/catalogo');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const SETOR = [
	{ produto: 1, descricao: 'PICOLÉ', estoque: 100, preco: 3.5, contagem: null, desconto: 0 },
	{ produto: 2, descricao: 'SORVETE', estoque: 20, preco: 12, contagem: null, desconto: 0 },
	{ produto: 3, descricao: 'BRINDE', estoque: 5, preco: 0, contagem: null, desconto: 0 },
];
const DESPESAS = [{ codigo: 1, descricao: 'COMBUSTÍVEL', sinal: 'N' }, { codigo: 2, descricao: 'TROCO INICIAL', sinal: 'P' }];
const base = (x = {}) => regras.normalizarAcerto({ data: '2026-11-23', vendedor: 7, setor: 2, ...x });

test('filtros: em aberto por padrão; situações conhecidas', () => {
	expect(regras.normalizarFiltros({})).toEqual({ texto: '', situacoes: ['A'] });
	expect(regras.normalizarFiltros({ situacoes: 'I,F,X,F' }).situacoes).toEqual(['I', 'F']);
	const c = regras.condicoesBusca({ texto: 'ana 12', situacoes: ['A'] });
	expect(c.sql).toMatch(/av.SITUACAO IN \(:situacoes\)/);
	expect(c.sql).toMatch(/av.CODIGO = :n1 OR av.VENDEDOR = :n1/);
	expect(c.params).toMatchObject({ t0: '%ana%', n1: 12 });
});

describe('cálculo', () => {
	test('contagem começa no estoque: nada vendido', () => {
		const r = regras.calcular({ produtos: SETOR });
		expect(r.linhas.map((l) => [l.contagem, l.quantidade, l.total])).toEqual([[100, 0, 0], [20, 0, 0], [5, 0, 0]]);
		expect(r.com_venda).toBe(false);
		expect(r.preco_zerado).toBe(true);
	});
	test('com venda: totais dos produtos, desconto e saldo com despesas positivas e negativas', () => {
		const a = base({ produtos: [{ produto: 1, contagem: 60, desconto: '5,00' }, { produto: 2, contagem: '18' }], despesas: [{ codigo: 1, valor: '30' }, { codigo: 2, valor: 50 }] });
		const r = regras.conferirProdutos(a, SETOR, DESPESAS);
		expect(r.linhas.map((l) => [l.produto, l.quantidade, l.total])).toEqual([[1, 40, 135], [2, 2, 24], [3, 0, 0]]);
		expect(r).toMatchObject({ com_venda: true, total_produtos: 164, total_descontos: 5, total_liquido: 159, total_outros: 20, saldo_final: 179 });
	});
	test('sem produto vendido: totais digitados (como o desktop); sem total de produtos não grava', () => {
		const r = regras.conferirProdutos(base({ total_produtos: '1.200,00', total_descontos: '50' }), SETOR, DESPESAS);
		expect(r).toMatchObject({ com_venda: false, total_produtos: 1200, total_descontos: 50, total_liquido: 1150, saldo_final: 1150 });
		expect(falha(() => regras.conferirProdutos(base(), SETOR, DESPESAS)).message).toMatch(/valor do faturamento/);
	});
	test('estoque negativo no setor: a contagem começa negativa e grava sem venda desse produto', () => {
		const setor = [...SETOR, { produto: 4, descricao: 'PALLET', estoque: -310, preco: 34.3, contagem: null, desconto: 0 }];
		const a = base({ produtos: [{ produto: 1, contagem: 98 }, { produto: 4, contagem: -310 }] });
		expect(a.produtos[1].contagem).toBe(-310);
		const r = regras.conferirProdutos(a, setor, DESPESAS);
		expect(r.linhas.find((l) => l.produto === 4)).toMatchObject({ quantidade: 0, total: 0 });
		expect(r.total_produtos).toBe(7);
	});
	test('contagem maior que o estoque, desconto maior que a venda, produto fora do setor e despesa desconhecida', () => {
		const e = falha(() => regras.conferirProdutos(base({
			produtos: [{ produto: 1, contagem: 101 }, { produto: 2, contagem: 19, desconto: 13 }, { produto: 9, contagem: 1 }], despesas: [{ codigo: 99, valor: 1 }],
		}), SETOR, DESPESAS));
		expect(e.status).toBe(422);
		expect(e.detalhes).toEqual([
			'1 - PICOLÉ: a contagem (101) não pode ser maior que o estoque no setor (100)',
			'2 - SORVETE: o desconto passa do valor vendido',
			'Produto(s) fora do setor: 9',
			'Despesa(s) não cadastrada(s): 99',
		]);
	});
});

test('dados obrigatórios e números inválidos numa mensagem só', () => {
	const e = falha(() => regras.normalizarAcerto({ data: '2026-02-30', produtos: [{ produto: 1, contagem: 'x' }], despesas: [{ codigo: 1, valor: 'x' }] }));
	expect(e.message).toBe('Informe uma data válida, o vendedor, o setor. Confira os valores: produto 1, despesa 1.');
});

describe('situações', () => {
	test('em aberto: tudo; finalizado: estornar e só despesas; faturado: só despesas', () => {
		expect(regras.situacao({ situacao: 'A' })).toEqual({ alterar: true, alterar_despesas: true, finalizar: true, estornar: false, excluir: true });
		expect(regras.situacao({ situacao: 'I' })).toEqual({ alterar: false, alterar_despesas: true, finalizar: false, estornar: true, excluir: false });
		expect(regras.situacao({ situacao: 'F' })).toMatchObject({ estornar: false, excluir: false, finalizar: false });
	});
	test('motivos do desktop', () => {
		expect(regras.motivoRecusa('estornar', { situacao: 'F' })).toMatch(/faturado/);
		expect(regras.motivoRecusa('estornar', { situacao: 'A' })).toMatch(/ainda não foi finalizado/);
		expect(regras.motivoRecusa('excluir', { situacao: 'I' })).toMatch(/em aberto/);
		expect(regras.motivoRecusa('finalizar', { situacao: 'A' })).toBe('');
	});
});

test('colunas ordenáveis', () => {
	expect(Object.values(catalogo.colunas()).filter((c) => c.ordem).map((c) => c.ordem)).toEqual(['codigo', 'vendedor', 'data', 'situacao', 'saldo_final', 'finalizado_em']);
});
