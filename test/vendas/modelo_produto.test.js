/*
 * Testes dos modelos de produto (services/vendas/modelo_produto), sem banco: conferência da tela, filtro da listagem
 * (só ativos por padrão) e o catálogo. O fluxo gravado (novo, repetido, inativar, exclusão em uso) foi testado no
 * banco real.
 * Rodar: npx jest test/vendas/modelo_produto
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x' }));

const regras = require('../../services/vendas/modelo_produto/regras');
const catalogo = require('../../services/vendas/modelo_produto/catalogo');
const consulta = require('../../services/vendas/modelo_produto/consulta');
const { compilar } = require('../../utils/filtro_avancado');

describe('conferência', () => {
	test('descrição em maiúsculas; a situação é gravada (o desktop não gravava)', () => {
		expect(regras.normalizar({ descricao: ' linha  pino ' })).toEqual({ DESCRICAO: 'LINHA PINO', ATIVO: 'S' });
		expect(regras.normalizar({ descricao: 'X', ativo: 'N' }).ATIVO).toBe('N');
	});
	test('descrição obrigatória e até 50', () => {
		expect(() => regras.normalizar({ descricao: '  ' })).toThrow('Informe a descrição');
		expect(() => regras.normalizar({ descricao: 'x'.repeat(51) })).toThrow('até 50');
	});
});

describe('listagem', () => {
	test('só ativos por padrão; texto busca a descrição e número também o código', () => {
		const c = consulta.condicoes({ texto: '12 pino' });
		expect(c.where).toMatch(/IFNULL\(m\.ATIVO, 'S'\) <> 'N'/);
		expect(c.where).toMatch(/m\.ID = :n0/);
		expect(c.repl).toMatchObject({ n0: 12, t1: '%pino%' });
		expect(consulta.condicoes({ mostrar_inativos: '1' }).where).not.toMatch(/ATIVO/);
	});
});

describe('catálogo', () => {
	test('toda coluna que ordena tem a expressão; as sem dado têm SQL; os filtros prontos compilam', () => {
		for (const c of Object.values(catalogo.colunas())) {
			if (c.ordem) expect(catalogo.ORDENACOES()[c.ordem]).toBeDefined();
			if (!c.dado) expect(c.sql).toBeDefined();
		}
		for (const a of catalogo.ATALHOS) expect(compilar(a.definicao, catalogo.campos()).sql).toBeTruthy();
	});
});
