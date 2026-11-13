/*
 * Testes do cadastro de padronizados (services/vendas/padronizado), sem banco: cabeçalho, itens (totais e desconto em
 * valor ou percentual), preço mínimo, alteração de item, características e o catálogo da grid/filtro avançado.
 * O fluxo gravado (novo, repetidos, preço mínimo, fotos, exclusão) foi testado no banco real.
 * Rodar: npx jest test/vendas/padronizado
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '' }));

const regras = require('../../services/vendas/padronizado/regras');
const catalogo = require('../../services/vendas/padronizado/catalogo');
const consulta = require('../../services/vendas/padronizado/consulta');
const { compilar } = require('../../utils/filtro_avancado');

describe('cabeçalho', () => {
	test('descrição e identificação obrigatórias, todos os problemas de uma vez', () => {
		expect.assertions(2);
		try { regras.cabecalho({ descricao: ' ', identificacao: '', origem: '9', peso: 'x' }); } catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes).toEqual(expect.arrayContaining(['Informe a descrição.', 'Informe a identificação.', 'Escolha a origem da mercadoria.']));
		}
	});

	test('peso guarda as casas decimais (o desktop gravava como inteiro) e S/N têm padrão', () => {
		const c = regras.cabecalho({ descricao: 'KIT', identificacao: 'K1', peso: '2,5' });
		expect(c.peso).toBe(2.5);
		expect(c.ativo).toBe('S');
		expect(c.permitir_venda_sax).toBe('S');
		expect(c.destacar).toBe('N');
	});

	test('descrição com mais de 50 caracteres é recusada', () => {
		expect(() => regras.cabecalho({ descricao: 'x'.repeat(51), identificacao: 'K' })).toThrow('Descrição: até 50 caracteres');
	});
});

describe('itens', () => {
	test('desconto em valor calcula o percentual; em percentual calcula o valor', () => {
		const [a, b] = regras.itens([
			{ produto: 1, quantidade: 2, valor_unitario: '10,00', valor_desconto: '1,00' },
			{ produto: 2, quantidade: 3, valor_unitario: 5, percentual_desconto: 10 },
		]);
		expect(a).toMatchObject({ seq: 1, valor_subtotal: 20, valor_desconto: 1, percentual_desconto: 5, valor_total: 19 });
		expect(b).toMatchObject({ seq: 2, valor_subtotal: 15, valor_desconto: 1.5, percentual_desconto: 10, valor_total: 13.5 });
		expect(regras.totalPadronizado([a, b])).toBe(32.5);
	});

	test('produto repetido, quantidade zero e desconto maior que o item são recusados', () => {
		expect.assertions(3);
		try {
			regras.itens([{ produto: 1, quantidade: 1, valor_unitario: 1 }, { produto: 1, quantidade: 0, valor_unitario: 1 }, { produto: 3, quantidade: 1, valor_unitario: 1, valor_desconto: 5 }]);
		} catch (e) {
			expect(e.detalhes).toEqual(expect.arrayContaining([expect.stringMatching(/já está no item 001/)]));
			expect(e.detalhes).toEqual(expect.arrayContaining([expect.stringMatching(/quantidade deve ser maior/)]));
			expect(e.detalhes).toEqual(expect.arrayContaining([expect.stringMatching(/desconto passa do valor/)]));
		}
	});

	test('sem itens não grava', () => {
		expect(() => regras.itens([])).toThrow('ao menos um produto');
	});

	test('só os itens novos ou alterados passam pelas regras de preço', () => {
		const gravado = { unidade: 1, tabela: 1, quantidade: 2, valor_unitario: 10, valor_desconto: 0 };
		expect(regras.itemAlterado({ ...gravado }, gravado)).toBe(false);
		expect(regras.itemAlterado({ ...gravado, quantidade: 3 }, gravado)).toBe(true);
		expect(regras.itemAlterado(gravado, undefined)).toBe(true);
	});
});

describe('preço mínimo', () => {
	test('tabela menos o desconto máximo, na unidade do item', () => {
		expect(regras.precoMinimo({ preco: 100, fator: 2, descontoMaximo: 10 })).toBe(180);
	});
	test('com promoção válida, o preço promocional; sem preço na tabela, sem mínimo', () => {
		expect(regras.precoMinimo({ preco: 100, promocao: 80, descontoMaximo: 50 })).toBe(80);
		expect(regras.precoMinimo({ preco: 0 })).toBeNull();
	});
});

describe('características', () => {
	const catalogoCarac = [{ codigo: 1, descricao: 'ALTURA', tipo: 'NUMERO' }, { codigo: 2, descricao: 'COR', tipo: 'TEXTO' }];
	test('número vira "15,00" como o desktop grava; texto fica como veio', () => {
		expect(regras.caracteristicas([{ caracteristica: 1, valor: '15', mult: 'S' }, { caracteristica: 2, valor: 'AZUL' }], catalogoCarac))
			.toEqual([{ caracteristica: 1, valor: '15,00', mult: 'S' }, { caracteristica: 2, valor: 'AZUL', mult: 'N' }]);
	});
	test('número inválido e característica inexistente são recusados', () => {
		expect(() => regras.caracteristicas([{ caracteristica: 1, valor: 'abc' }], catalogoCarac)).toThrow('ALTURA: informe um número');
		expect(() => regras.caracteristicas([{ caracteristica: 9 }], catalogoCarac)).toThrow('Característica 9 não encontrada');
	});
});

describe('catálogo e listagem', () => {
	test('toda coluna que ordena tem a expressão de ordenação; os filtros prontos compilam', () => {
		for (const c of Object.values(catalogo.colunas())) {
			if (c.ordem) expect(catalogo.ORDENACOES()[c.ordem]).toBeDefined();
			if (!c.dado) expect(c.sql).toBeDefined();
		}
		for (const a of catalogo.ATALHOS) expect(compilar(a.definicao, catalogo.campos()).sql).toBeTruthy();
	});

	test('"contém o produto" vira EXISTS nos itens', () => {
		const r = compilar({ op: 'E', itens: [{ campo: 'produto', operador: 'em', valor: ['161'] }] }, catalogo.campos());
		expect(r.sql).toMatch(/EXISTS \(SELECT 1 FROM publico\.ite_padr i WHERE i\.PADRONIZADO = p\.CODIGO AND i\.PROD_SERV IN/);
	});

	test('um tipo por vez (produtos por padrão, tipo=S serviços), ativos por padrão; texto busca nos códigos e número no código', () => {
		const c = consulta.condicoes({ texto: '123 kit' });
		expect(c.where).toMatch(/p\.PROD_SERV = :tipo/);
		expect(c.repl.tipo).toBe('P');
		expect(consulta.condicoes({ tipo: 's' }).repl.tipo).toBe('S');
		expect(c.where).toMatch(/IFNULL\(p\.ATIVO, 'S'\) <> 'N'/);
		expect(c.where).toMatch(/p\.OUTRO_COD LIKE :t0/);
		expect(c.repl.n0).toBe(123);
		expect(consulta.condicoes({ mostrar_inativos: '1' }).where).not.toMatch(/ATIVO/);
	});
});

describe('padronizados de serviços', () => {
	test('tipoDe: S é serviço; o resto é produto', () => {
		expect(['S', 's', 'P', '', undefined, 'X'].map(regras.tipoDe)).toEqual(['S', 'S', 'P', 'P', 'P', 'P']);
	});

	test('itens de serviço: sem unidade e sem tabela, mensagens falam em serviço', () => {
		const [i] = regras.itens([{ produto: 9, unidade: 4, tabela: 2, quantidade: '2', valor_unitario: '150,00', percentual_desconto: '10' }], 'S');
		expect(i).toMatchObject({ produto: 9, unidade: 0, tabela: 0, valor_subtotal: 300, valor_desconto: 30, valor_total: 270 });
		expect(() => regras.itens([], 'S')).toThrow('Inclua ao menos um serviço no padronizado.');
		let erros = [];
		try { regras.itens([{ produto: 9, quantidade: 1 }, { produto: 9, quantidade: 1 }], 'S'); } catch (e) { erros = e.detalhes; }
		expect(erros[0]).toBe('Item 002: o serviço 9 já está no item 001.');
	});
});
