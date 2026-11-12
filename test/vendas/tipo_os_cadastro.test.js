/*
 * Testes dos tipos de OS (services/vendas/tipo_os_cadastro), sem banco: conferência da tela, numeração da lista de
 * status (itens mantidos), cor do Delphi e o catálogo. O fluxo gravado (novo, repetido, lista alterada, exclusão com a
 * lista) foi testado no banco real.
 * Rodar: npx jest test/vendas/tipo_os_cadastro
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x' }));

const regras = require('../../services/vendas/tipo_os_cadastro/regras');
const catalogo = require('../../services/vendas/tipo_os_cadastro/catalogo');
const { compilar } = require('../../utils/filtro_avancado');

describe('conferência', () => {
	test('descrição em maiúsculas; sem "Exigir status" a lista não vale', () => {
		expect(regras.normalizar({ descricao: ' garantia  externa ', exigir_laudo: true, status: [{ status: 1 }] }))
			.toEqual({ colunas: { DESCRICAO: 'GARANTIA EXTERNA', EXIGIR_LAUDO: 'S', EXIGIR_STATUS: 'N' }, status: [] });
	});
	test('lista com status, obrigatório S/N, sem repetir; vazia é recusada', () => {
		expect(regras.normalizar({ descricao: 'X', exigir_status: 'S', status: [{ status: '3', obrigatorio: 'S' }, { status: 5 }, { status: 0 }] }).status)
			.toEqual([{ status: 3, obrigatorio: 'S' }, { status: 5, obrigatorio: 'N' }]);
		expect(() => regras.normalizar({ descricao: 'X', exigir_status: 'S', status: [{ status: 3 }, { status: 3 }] })).toThrow('mais de uma vez');
		expect(() => regras.normalizar({ descricao: '', exigir_status: 'S' })).toThrow('Informe a descrição. Com "Exigir status" ligado');
		expect(() => regras.normalizar({ descricao: 'x'.repeat(51) })).toThrow('até 50');
	});
});

describe('numeração da lista', () => {
	test('quem continua mantém o item; os novos entram depois do maior (o desktop renumerava tudo)', () => {
		const gravados = [{ status: 2, item: 1 }, { status: 3, item: 2 }, { status: 4, item: 3 }];
		expect(regras.numerar([{ status: 2 }, { status: 4 }, { status: 9 }], gravados)).toEqual([{ status: 2, item: 1 }, { status: 4, item: 3 }, { status: 9, item: 4 }]);
	});
	test('lista nova começa em 1', () => {
		expect(regras.numerar([{ status: 7 }, { status: 8 }])).toEqual([{ status: 7, item: 1 }, { status: 8, item: 2 }]);
	});
});

describe('cor e catálogo', () => {
	test('TColor do Delphi (BGR) vira #RRGGBB', () => {
		expect(regras.corHex(0x0080FF)).toBe('#ff8000');
		expect(regras.corHex(null)).toBe('#000000');
	});
	test('toda coluna que ordena tem a expressão; as sem dado têm SQL; os filtros prontos compilam', () => {
		for (const c of Object.values(catalogo.colunas())) {
			if (c.ordem) expect(catalogo.ORDENACOES()[c.ordem]).toBeDefined();
			if (!c.dado) expect(c.sql).toBeDefined();
		}
		for (const a of catalogo.ATALHOS) expect(compilar(a.definicao, catalogo.campos()).sql).toBeTruthy();
	});
});
