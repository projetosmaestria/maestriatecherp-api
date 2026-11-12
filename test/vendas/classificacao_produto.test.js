/*
 * Testes da classificação de produtos (services/vendas/classificacao_produto), sem banco: máscara e níveis, próximo
 * código, ajuste de estrutura (inclusive os 7º/8º níveis e conflitos), conferência da tela e o catálogo.
 * O fluxo gravado (nova, repetidas, inativar/reativar, ajuste aplicado) foi testado no banco real.
 * Rodar: npx jest test/vendas/classificacao_produto
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x' }));

const regras = require('../../services/vendas/classificacao_produto/regras');
const catalogo = require('../../services/vendas/classificacao_produto/catalogo');
const { impedeInativar } = require('../../services/vendas/classificacao_produto/gravacao');
const { compilar } = require('../../utils/filtro_avancado');

describe('máscara e níveis', () => {
	test('nível, pai e ancestrais saem do código', () => {
		expect(regras.nivel('23.12.001')).toBe(3);
		expect(regras.pai('23.12.001')).toBe('23.12');
		expect(regras.pai('23')).toBe('');
		expect(regras.ancestrais('23.12.001')).toEqual(['23', '23.12']);
	});
	test('código válido segue 00.00.000.000.0000.0000.0000.0000', () => {
		expect(regras.valido('01')).toBe(true);
		expect(regras.valido('01.02.003.004.0005.0006.0007.0008')).toBe(true);
		expect(regras.valido('1.1')).toBe(false);
		expect(regras.valido('50.01.001.001.0001.0001.00001')).toBe(false);
		expect(regras.valido('01.02.003.004.0005.0006.0007.0008.0009')).toBe(false);
	});
});

describe('próximo código', () => {
	test('depois do maior irmão, no tamanho do nível', () => {
		expect(regras.proximo('', ['01', '23', '50'])).toBe('51');
		expect(regras.proximo('23', ['23.01', '23.18', '24.40'])).toBe('23.19');
		expect(regras.proximo('23.12', [])).toBe('23.12.001');
	});
	test('nível cheio ou último nível', () => {
		expect(() => regras.proximo('', ['99'])).toThrow('Não há mais códigos livres');
		expect(() => regras.proximo('01.01.001.001.0001.0001.0001.0001', [])).toThrow('último nível');
	});
});

describe('ajuste de estrutura', () => {
	test('completa com zeros e tira só zeros à esquerda (o desktop cortava dígitos e perdia o 7º e 8º níveis)', () => {
		expect(regras.ajustar('1.2.3')).toBe('01.02.003');
		expect(regras.ajustar('50.01.001.001.0001.0001.00002')).toBe('50.01.001.001.0001.0001.0002');
		expect(regras.ajustar('123')).toBeNull();
		expect(regras.ajustar('A.1')).toBeNull();
	});

	test('plano: código, nível e pai pelo prefixo; colisão vira conflito e a linha fica como está', () => {
		const linhas = [
			{ ID: 1, NOME: 'A', COD_CLASSIFICACAO: '1', SUPERIOR: 0, ID_CLASSIFICACAO_TITULAR: 0 },
			{ ID: 2, NOME: 'B', COD_CLASSIFICACAO: '01.01', SUPERIOR: 1, ID_CLASSIFICACAO_TITULAR: 9 },
			{ ID: 3, NOME: 'C', COD_CLASSIFICACAO: '1.1', SUPERIOR: 1, ID_CLASSIFICACAO_TITULAR: 1 },
			{ ID: 4, NOME: 'D', COD_CLASSIFICACAO: '07.01', SUPERIOR: 1, ID_CLASSIFICACAO_TITULAR: 0 },
		];
		const p = regras.planejarAjuste(linhas);
		expect(p.mudancas).toEqual(expect.arrayContaining([
			{ id: 1, nome: 'A', de: '1', para: '01', superior: 0, titular: 0, motivos: ['código'] },
			{ id: 2, nome: 'B', de: '01.01', para: '01.01', superior: 1, titular: 1, motivos: ['classificação pai'] },
		]));
		expect(p.conflitos).toEqual([expect.objectContaining({ id: 3, motivo: expect.stringMatching(/mesmo código da classificação 2/) })]);
		expect(p.sem_pai).toEqual([expect.objectContaining({ id: 4 })]);
	});
});

describe('conferência', () => {
	test('nova: nome em maiúsculas e código no padrão; alteração não muda o código', () => {
		expect(regras.normalizar({ codigo: '01.02', nome: ' bombas  de ferro ' }, { novo: true })).toEqual({ NOME: 'BOMBAS DE FERRO', ATIVO: 'S', COD_CLASSIFICACAO: '01.02' });
		expect(regras.normalizar({ codigo: '99', nome: 'x', ativo: 'N' }, { novo: false })).toEqual({ NOME: 'X', ATIVO: 'N' });
		expect(() => regras.normalizar({ codigo: '1.2', nome: '' }, { novo: true })).toThrow('Informe o nome. O código deve seguir o padrão');
	});
	test('inativar exige não ter ativas abaixo nem produtos', () => {
		const l = { COD_CLASSIFICACAO: '01', NOME: 'A' };
		expect(impedeInativar(l, { abaixo_ativas: 0, produtos: 0 })).toBeNull();
		expect(impedeInativar(l, { abaixo_ativas: 2, produtos: 3 })).toBe('01 - A: tem 2 classificação(ões) ativa(s) abaixo (inative as de baixo antes); está em 3 produto(s).');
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
});
