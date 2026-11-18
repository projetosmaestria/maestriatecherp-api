/*
 * Testes da impressão de pedidos em lote (services/vendas/impressao_pedido_lote), sem banco: filtros da tela (os do
 * desktop), lista de pedidos, opções da impressão, agrupamento por grade e o catálogo da grid/filtro avançado.
 * A listagem, a visibilidade e a marcação dos impressos foram testadas no banco real só com pedidos TESTE.
 * Rodar: npx jest test/vendas/impressao_pedido_lote
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({ visibilidade: async () => '' }));

const regras = require('../../services/vendas/impressao_pedido_lote/regras');
const catalogo = require('../../services/vendas/impressao_pedido_lote/catalogo');
const { grades } = require('../../services/vendas/impressao_pedido_lote/consulta');
const t = require('../../services/vendas/impressao_pedido_lote/tabelas');
const { compilar } = require('../../utils/filtro_avancado');

describe('filtros', () => {
	test('padrões do desktop: em aberto e faturados parcialmente, não impressos, data do pedido', () => {
		const f = regras.filtros({});
		expect(f.situacoes).toEqual(['AI', 'AP', 'FP']);
		expect(f.impresso).toBe('N');
		expect(f.tipo).toBe('todos');
		expect(f.data).toBe('pedido');
		expect(f.empresa).toBe('');
	});
	test('lê as situações, as datas (ISO ou dd/mm/aaaa), os códigos e ignora o que não existe', () => {
		const f = regras.filtros({
			situacoes: 'fi,BM,xx,FI', tipo: 'os', impresso: 'todos', empresa: '3', data: 'cadastro', de: '01/10/2026', ate: '2026-10-31',
			lote: '12', vendedor: 'abc', canal: 'precode', pronta_entrega: 'S', destacados: 'N', texto: '  joão  ',
		});
		expect(f.situacoes).toEqual(['FI', 'BM']);
		expect(f).toMatchObject({ tipo: 'os', impresso: 'todos', empresa: 3, data: 'cadastro', de: '2026-10-01', ate: '2026-10-31', lote: 12, vendedor: 0, canal: 'precode', pronta_entrega: true, destacados: false, texto: 'joão' });
	});
	test('empresa "nenhuma" (o "(QUALQUER)" do desktop) e tipo/canal inválidos', () => {
		const f = regras.filtros({ empresa: 'nenhuma', tipo: 'xx', canal: 'zz', impresso: 'talvez' });
		expect(f).toMatchObject({ empresa: 'nenhuma', tipo: 'todos', canal: '', impresso: 'N' });
	});
});

describe('pedidos', () => {
	test('códigos distintos, na ordem, sem inválidos', () => {
		expect(regras.pedidos([10, '11', 10, 'x', 0, '12'])).toEqual([10, 11, 12]);
		expect(regras.pedidos('5,6,5')).toEqual([5, 6]);
	});
	test('sem pedido ou acima do limite: 422', () => {
		expect(() => regras.pedidos([])).toThrow(/ao menos um pedido/);
		const muitos = Array.from({ length: t.LIMITE_IMPRESSAO + 1 }, (_, i) => i + 1);
		expect(() => regras.pedidos(muitos)).toThrow(/no máximo/);
	});
});

describe('opções da impressão', () => {
	test('padrões: relação completa, com valores, totais e marcando os impressos', () => {
		expect(regras.opcoesImpressao({})).toEqual({ modelo: 'completo', configuracao: 0, totais: true, valores: true, marcar: true });
	});
	test('configuração de impressão exige a configuração', () => {
		expect(() => regras.opcoesImpressao({ modelo: 'configuracao' })).toThrow(/configuração de impressão/);
		expect(regras.opcoesImpressao({ modelo: 'configuracao', configuracao: '4', totais: 'N', marcar: false })).toMatchObject({ configuracao: 4, totais: false, marcar: false });
	});
});

describe('grades', () => {
	test('agrupa os produtos por grade com quantidade e total', () => {
		const g = grades([
			{ grade: 2, nome_grade: 'Camisetas', quantidade: 2, total: 50 },
			{ grade: 0, nome_grade: '', quantidade: 1, total: 10 },
			{ grade: 2, nome_grade: 'Camisetas', quantidade: 3.5, total: 70.1 },
		]);
		expect(g.map((x) => [x.nome, x.itens.length, x.quantidade, x.total])).toEqual([['Camisetas', 2, 5.5, 120.1], ['Sem grade', 1, 1, 10]]);
	});
});

describe('catálogo', () => {
	test('colunas e campos do filtro avançado compilam', () => {
		const colunas = catalogo.colunas();
		expect(colunas.codigo.fixa).toBe(true);
		expect(Object.values(colunas).filter((c) => c.padrao).length).toBeGreaterThan(10);
		const r = compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['FI'] }, { campo: 'data_pedido', operador: 'ultimos_dias', valor: 7 }] }), catalogo.campos(), { permitido: () => true });
		expect(r.sql).toMatch(/c\.SITUACAO/);
		expect(r.sql).toMatch(/DATA_PEDIDO/);
		for (const a of catalogo.ATALHOS) expect(() => compilar(JSON.stringify(a.definicao), catalogo.campos(), { permitido: () => true })).not.toThrow();
	});
});
