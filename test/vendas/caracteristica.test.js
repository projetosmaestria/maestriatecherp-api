/*
 * Testes das características de produtos (services/vendas/caracteristica), sem banco: normalização, regra de valor
 * numérico (troca de tipo), impedimentos da exclusão e o catálogo da grid/filtro avançado.
 * O fluxo gravado (nova, repetida, troca de tipo, exclusão em uso) foi testado no banco real.
 * Rodar: npx jest test/vendas/caracteristica
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x' }));

const regras = require('../../services/vendas/caracteristica/regras');
const catalogo = require('../../services/vendas/caracteristica/catalogo');
const { impedimentos } = require('../../services/vendas/caracteristica/gravacao');
const { compilar } = require('../../utils/filtro_avancado');

describe('normalizar', () => {
	test('descrições em maiúsculas como no desktop; unidade como digitada; tipo numérico por padrão', () => {
		expect(regras.normalizar({ descricao: '  altura  total ', descricao_reduzida: 'alt', unidade: 'cm' }))
			.toEqual({ DESCRICAO: 'ALTURA TOTAL', DESCRICAO_REDUZIDA: 'ALT', UNIDADE: 'cm', TIPO: 'NUMERO' });
		expect(regras.normalizar({ descricao: 'x', unidade: 'UN', tipo: 'texto' }).TIPO).toBe('TEXTO');
		expect(regras.normalizar({ descricao: 'x', unidade: 'UN' }).DESCRICAO_REDUZIDA).toBeNull();
	});

	test('todos os problemas de uma vez', () => {
		expect.assertions(2);
		try { regras.normalizar({ descricao: 'A=B', unidade: 'METRO', tipo: 'DATA' }); } catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes).toEqual(['A descrição não pode ter ";" nem "=".', 'A unidade vai até 3 caracteres (ex.: CM, KG, MM).', 'Escolha o tipo: numérico ou texto.']);
		}
	});

	test('descrição e unidade obrigatórias; descrição até 50', () => {
		expect(() => regras.normalizar({ descricao: '', unidade: '' })).toThrow('Informe a descrição. Informe a unidade.');
		expect(() => regras.normalizar({ descricao: 'x'.repeat(51), unidade: 'UN' })).toThrow('até 50');
	});
});

describe('valor numérico (troca de tipo)', () => {
	test('aceita os formatos gravados pelo desktop', () => {
		['0', '15,000', '1.190,000', '-2,5', '', '  '].forEach((v) => expect(regras.ehNumero(v)).toBe(true));
	});
	test('recusa textos', () => {
		['95%', '2 atuadores', 'Botão Touch', '1,2,3'].forEach((v) => expect(regras.ehNumero(v)).toBe(false));
	});
});

describe('exclusão', () => {
	const livre = { produtos: 0, padronizados: 0, orcamentos: 0 };
	test('sem uso e fora do cálculo pode', () => {
		expect(impedimentos({ UTILIZADA_CALCULO_PESO: 'N', UTILIZADA_CALCULO_VOLUME: 'N' }, livre)).toEqual([]);
	});
	test('peso/volume e cada uso viram um motivo', () => {
		expect(impedimentos({ UTILIZADA_CALCULO_PESO: 'N', UTILIZADA_CALCULO_VOLUME: 'S' }, { produtos: 3, padronizados: 1, orcamentos: 2 })).toEqual([
			'entra no cálculo de peso/volume dos parâmetros do sistema', 'tem valor em 3 produto(s)', 'tem valor em 1 padronizado(s)', 'foi usada em 2 orçamento(s)/pedido(s)',
		]);
	});
});

describe('catálogo', () => {
	test('toda coluna que ordena tem a expressão; as sem dado têm SQL; os filtros prontos compilam', () => {
		for (const c of Object.values(catalogo.colunas())) {
			if (c.ordem) expect(catalogo.ORDENACOES[c.ordem]).toBeDefined();
			if (!c.dado) expect(c.sql).toBeDefined();
		}
		for (const a of catalogo.ATALHOS) expect(compilar(a.definicao, catalogo.campos()).sql).toBeTruthy();
	});

	test('sem principal.carac_orca o uso em orçamentos fica zero', () => {
		expect(catalogo.campos({ orcamentos: false }).qtd_orcamentos.sql).toBe('0');
		expect(catalogo.campos({ orcamentos: false }).em_uso.sql).not.toMatch(/carac_orca/);
		expect(catalogo.campos().em_uso.sql).toMatch(/carac_orca/);
	});
});
