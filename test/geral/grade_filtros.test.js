jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const f = require('../../controllers/geral/grade_filtros');

describe('Grades: catálogos do filtro avançado e das colunas', () => {
	const campos = f.campos(' AND st.FILIAL IN (1)');
	const colunas = f.colunas(' AND st.FILIAL IN (1)');

	test('todos os atalhos compilam pelo catálogo', () => {
		for (const a of f.ATALHOS) expect(compilar(a.definicao, campos).sql).toBeTruthy();
	});

	test('estoque atual usa só setores do estoque atual e as filiais liberadas', () => {
		expect(campos.estoque.sql).toContain("st.EST_ATUAL = 'X'");
		expect(campos.estoque.sql).toContain('st.FILIAL IN (1)');
		expect(colunas.estoque.sql).toBe(campos.estoque.sql);
	});

	test('colunas padrão são as da listagem anterior, com a grade fixa', () => {
		expect(colunasGrid.colunasPadrao(colunas)).toEqual(['grade', 'num_original', 'grupo', 'marca', 'qtd_variacoes', 'preco', 'ativo']);
		expect(colunasGrid.colunasValidas(colunas, 'estoque,xyz')).toEqual(['grade', 'estoque']);
	});

	test('rótulos de identificação seguem os parâmetros', () => {
		const c = f.colunas('', { id1: 'Nº original', id2: 'Cód. antigo' });
		expect(c.num_original.rotulo).toBe('Nº original');
		expect(f.campos('', { id1: 'Nº original', id2: 'Cód. antigo' }).outro_cod.rotulo).toBe('Cód. antigo');
	});

	test('campo fora do catálogo é recusado', () => {
		expect(() => compilar({ op: 'E', itens: [{ campo: 'g.CODIGO; DROP', operador: 'igual', valor: 1 }] }, campos)).toThrow();
	});
});
