const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const f = require('../../controllers/vendas/produtos_locados_filtros');
const { _interno } = require('../../controllers/vendas/produtos_locados');

describe('Produtos locados: situação', () => {
	test('sem situação informada: só os locados', () => {
		expect(_interno.situacoesPedidas({})).toEqual(['L']);
	});
	test('devolvidos inclui o retorno sem registro', () => {
		expect(_interno.situacoesPedidas({ situacao: 'devolvidos' })).toEqual(['D', 'R']);
	});
	test('todos inclui devolução não registrada e vendido', () => {
		expect(_interno.situacoesPedidas({ situacao: 'todos' })).toEqual(expect.arrayContaining(['L', 'D', 'R', 'N', 'V']));
	});
	test('situação inválida vale locados', () => {
		expect(_interno.situacoesPedidas({ situacao: 'xx' })).toEqual(['L']);
	});
	test('ordem da situação: devolução válida, retorno por nota, locada de novo, venda, locado', () => {
		const sql = f.SQL_SITUACAO.replace(/\s+/g, ' ');
		const posicoes = ["THEN 'D'", "THEN 'R'", "THEN 'N'", "THEN 'V'", "ELSE 'L'"].map((t) => sql.indexOf(t));
		expect(posicoes.every((p, i) => p > 0 && (i === 0 || p > posicoes[i - 1]))).toBe(true);
	});
});

describe('Produtos locados: telefone', () => {
	test('ignora telefones de preenchimento e usa o próximo', () => {
		expect(_interno.telefoneUtil('(00)0000-0000', '(  )    -', '(44)3333-1234')).toBe('(44)3333-1234');
		expect(_interno.telefoneUtil('', null)).toBe('');
	});
});

describe('Produtos locados: catálogos', () => {
	test('toda coluna das visões tem tipo, rótulo e campo de ordenação', () => {
		for (const catalogo of [f.colunas(), f.colunasResumo()]) {
			for (const c of Object.values(catalogo)) {
				expect(c.rotulo).toBeTruthy();
				expect(c.tipo).toBeTruthy();
				expect(typeof c.ordem === 'string' || c.ordem === false).toBe(true);
			}
		}
	});
	test('série e produto não saem da grid; o padrão tem as colunas do relatório do desktop', () => {
		expect(colunasGrid.colunasValidas(f.colunas(), 'dias')).toEqual(['serie', 'produto', 'dias']);
		expect(colunasGrid.colunasPadrao(f.colunas())).toEqual(expect.arrayContaining(['serie', 'produto', 'cliente', 'nota', 'data_locacao']));
	});
	test('ordenações da visão itens existem para as colunas ordenáveis', () => {
		for (const c of Object.values(f.colunas())) if (c.ordem) expect(_interno.ORDENACOES_ITENS[c.ordem]).toBeTruthy();
	});
	test('todos os campos do filtro avançado compilam', () => {
		for (const [campo, c] of Object.entries(f.campos())) {
			const condicao = c.tipo === 'texto' ? { campo, operador: 'contem', valor: 'a' }
				: c.tipo === 'numero' ? { campo, operador: 'maior', valor: 1 }
					: c.tipo === 'data' ? { campo, operador: 'depois', valor: '2026-01-01' }
						: c.tipo === 'sn' ? { campo, operador: 'sim' }
							: { campo, operador: 'em', valor: ['1'] };
			const r = compilar(JSON.stringify({ op: 'E', itens: [condicao] }), f.campos());
			expect(r.sql).toBeTruthy();
		}
	});
	test('filtros prontos compilam', () => {
		const prontos = [
			{ op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['L'] }, { campo: 'dias', operador: 'maior', valor: 365 }] },
			{ op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['R', 'N'] }] },
		];
		for (const p of prontos) expect(compilar(JSON.stringify(p), f.campos()).sql).toBeTruthy();
	});
});
