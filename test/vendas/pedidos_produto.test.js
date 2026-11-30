const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const f = require('../../controllers/vendas/pedidos_produto_filtros');
const { _interno } = require('../../controllers/vendas/pedidos_produto');

describe('Pedidos por produto: fases e situações', () => {
	test('sem nada informado: pedidos em aberto e faturados (padrão do desktop)', () => {
		expect(_interno.fasesPedidas({})).toEqual({ P: ['AI', 'AP', 'FP', 'FI'] });
	});
	test('orçamentos: padrão em aberto', () => {
		expect(_interno.fasesPedidas({ fase: 'orcamentos' })).toEqual({ O: ['EA'] });
	});
	test('"Reprovado" fica separado por fase (no desktop o RE de pedidos trazia os orçamentos reprovados)', () => {
		expect(_interno.fasesPedidas({ fase: 'ambos', situacao: 'P:AI,O:RE' })).toEqual({ P: ['AI'], O: ['RE'] });
	});
	test('situação que não existe na fase é ignorada', () => {
		expect(_interno.fasesPedidas({ fase: 'pedidos', situacao: 'P:EA,P:FI' })).toEqual({ P: ['FI'] });
	});
	test('com situações escolhidas só de uma fase, a outra fica com todas as suas (nunca sem filtro)', () => {
		expect(_interno.fasesPedidas({ fase: 'ambos', situacao: 'P:CA' })).toEqual({ P: ['CA'], O: ['EA', 'RE', 'CA'] });
	});
	test('fase inválida vale pedidos', () => {
		expect(Object.keys(_interno.fasesPedidas({ fase: 'xx' }))).toEqual(['P']);
	});
});

describe('Pedidos por produto: catálogos', () => {
	test('toda coluna das duas visões tem tipo, rótulo e campo de ordenação', () => {
		for (const catalogo of [f.colunas(), f.colunasResumo()]) {
			for (const [chave, c] of Object.entries(catalogo)) {
				expect(c.rotulo).toBeTruthy();
				expect(c.tipo).toBeTruthy();
				expect(c.dado || chave).toBeTruthy();
				expect(typeof c.ordem === 'string' || c.ordem === false).toBe(true);
			}
		}
	});
	test('produto e pedido não saem da grid; o padrão tem as colunas do relatório do desktop', () => {
		expect(colunasGrid.colunasValidas(f.colunas(), 'total')).toEqual(['pedido', 'produto', 'total']);
		expect(colunasGrid.colunasPadrao(f.colunas())).toEqual(expect.arrayContaining(['pedido', 'produto', 'quantidade', 'unitario', 'data']));
		expect(colunasGrid.colunasPadrao(f.colunasResumo())).toEqual(expect.arrayContaining(['produto', 'quantidade', 'peso']));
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
	test('previsão vencida é um operador próprio do campo', () => {
		const r = compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'previsao', operador: 'vencida' }] }), f.campos());
		expect(r.sql).toContain('CURDATE()');
	});
	test('saldo a atender só conta nos em aberto', () => {
		expect(f.SQL.saldo).toContain("c.SITUACAO IN ('EA', 'AI', 'AP', 'FP')");
	});
});
