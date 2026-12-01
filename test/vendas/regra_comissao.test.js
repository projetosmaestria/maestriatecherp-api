/*
 * Testes das regras de comissão (services/vendas/regra_comissao), sem banco: normalização do que a tela manda
 * (aplicações, listas, condições e faixas), conflito entre regras, prioridade e o catálogo da grid/filtro avançado.
 * O fluxo gravado (nova, conflito, alteração com faixas, conferência das listas, exclusão) foi testado no banco real.
 * Rodar: npx jest test/vendas/regra_comissao
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '' }));

const regras = require('../../services/vendas/regra_comissao/regras');
const catalogo = require('../../services/vendas/regra_comissao/catalogo');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({
	descricao: 'REGRA', comissao: '3,5', aplicacao: { produtos: { tipo: 'G' }, servicos: { tipo: 'G' }, vendedores: { tipo: 'E', itens: [{ codigo: 7 }] } }, ...extra,
});

describe('normalizar', () => {
	test('converte a tela nas colunas e nos itens; dimensão não informada fica geral', () => {
		const n = regras.normalizar(base());
		expect(n.colunas).toMatchObject({ DESCRICAO: 'REGRA', COMISSAO: 3.5, APLIC_VEND: 'E', APLIC_TAB: 'G', APLIC_PROD: 'G' });
		expect(n.itens).toEqual([{ tipo: 'V', codigo: 7, aux: 0 }]);
		expect(n.faixas).toEqual([]);
	});

	test('descrição obrigatória e comissão entre 0 e 100', () => {
		expect(() => regras.normalizar(base({ descricao: ' ' }))).toThrow('Informe a descrição');
		expect(() => regras.normalizar(base({ comissao: 150 }))).toThrow('entre 0 e 100');
	});

	test('LBV só com o percentual variável, como no desktop', () => {
		expect(regras.normalizar(base({ tipo_percentual: 'F', usar_lbv: 'S' })).colunas.USAR_LBV).toBe('N');
		expect(regras.normalizar(base({ tipo_percentual: 'V', usar_lbv: 'S', lbv_base: '12,5' })).colunas).toMatchObject({ USAR_LBV: 'S', LBV_BASE: 12.5 });
	});

	test('específica sem itens é recusada', () => {
		expect(() => regras.normalizar(base({ aplicacao: { produtos: { tipo: 'G' }, vendedores: { tipo: 'E', itens: [] } } }))).toThrow();
	});

	test('itens repetidos entram uma vez', () => {
		const n = regras.normalizar(base({ aplicacao: { produtos: { tipo: 'G' }, vendedores: { tipo: 'E', itens: [7, { codigo: 7 }, '8'] } } }));
		expect(n.itens.map((x) => x.codigo)).toEqual([7, 8]);
	});

	test('faixas só com a opção ligada: vazias saem, ficam em ordem e valor repetido é recusado', () => {
		expect(regras.normalizar(base({ faixas: [{ ate: 10, percentual: 1 }] })).faixas).toEqual([]);
		const n = regras.normalizar(base({ faixa_valor: 'S', faixas: [{ ate: 5000, percentual: 4 }, { ate: '1.000,00', percentual: 2 }, { ate: 0, percentual: 0 }] }));
		expect(n.faixas).toEqual([{ ate: 1000, percentual: 2 }, { ate: 5000, percentual: 4 }]);
		expect(() => regras.normalizar(base({ faixa_valor: 'S', faixas: [{ ate: 100, percentual: 1 }, { ate: 100, percentual: 2 }] }))).toThrow('se repete');
	});
});

describe('conflito e prioridade', () => {
	const regra = (vend) => regras.normalizar(base({ aplicacao: { produtos: { tipo: 'G' }, servicos: { tipo: 'G' }, vendedores: { tipo: 'E', itens: vend } } }));

	test('mesmas aplicações com vendedor em comum conflitam e dizem a dimensão', () => {
		expect(regras.conflito(regra([7, 8]), regra([8]))).toEqual(['Vendedores e indicações']);
	});

	test('listas sem item em comum ou condição diferente não conflitam', () => {
		expect(regras.conflito(regra([7]), regra([9]))).toEqual([]);
		const outra = regra([7]);
		outra.colunas.DESCONTO = 'S';
		expect(regras.conflito(regra([7]), outra)).toEqual([]);
	});

	test('prioridade: específica por produto/serviço 1, condicional 2, geral 3', () => {
		expect(regras.prioridade({ APLIC_PROD: 'E', APLIC_SERV: 'G' })).toBe(1);
		expect(regras.prioridade({ APLIC_PROD: 'N', APLIC_SERV: 'E' })).toBe(1);
		expect(regras.prioridade({ APLIC_PROD: 'C', APLIC_SERV: 'G' })).toBe(2);
		expect(regras.prioridade({ APLIC_PROD: 'G', APLIC_SERV: 'G' })).toBe(3);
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

	test('"vale para o vendedor" inclui as regras gerais e as específicas com ele na lista', () => {
		const r = compilar({ op: 'E', itens: [{ campo: 'vendedor', operador: 'em', valor: ['12'] }] }, catalogo.campos());
		expect(r.sql).toMatch(/r\.APLIC_VEND = 'G' OR EXISTS \(SELECT 1 FROM principal\.itens_regra_comis i WHERE i\.REGRA = r\.CODIGO AND i\.TIPO = 'V'/);
	});

	test('cada dimensão tem a opção de filtro com as aplicações possíveis', () => {
		const o = catalogo.opcoes();
		for (const d of regras.DIMENSOES) expect(o[`aplic_${d.chave}`].map((x) => x.valor)).toEqual(d.aplicacoes);
	});
});
