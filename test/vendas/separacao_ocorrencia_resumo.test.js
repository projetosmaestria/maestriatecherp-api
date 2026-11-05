const { montarResumo, taxaErro } = require('../../services/vendas/separacao_ocorrencia_resumo');

describe('taxa de erro da separação', () => {
	test('ocorrências ÷ (leituras aceitas + ocorrências)', () => {
		expect(taxaErro(5, 95)).toBe(5);
		expect(taxaErro(1, 2)).toBe(33.33);
		expect(taxaErro(0, 0)).toBe(0);
	});

	test('com filtro só nas ocorrências, o denominador são todas as leituras feitas', () => {
		// 2 ocorrências do tipo filtrado em sessões que tiveram 10 ocorrências e 90 leituras aceitas
		expect(taxaErro(2, 90, 10)).toBe(2);
	});

	test('ocorrências sem sessão nunca deixam a taxa acima de 100%', () => {
		expect(taxaErro(4, 0, 0)).toBe(100);
		expect(taxaErro(6, 10, 2)).toBe(37.5);
	});
});

describe('montarResumo', () => {
	const base = {
		sessoes: { sessoes: 4, leituras: 90, ocorrencias: 10 },
		totalOcorrencias: 10,
		porTipo: [{ tipo: 'FORA_DO_PEDIDO', qtd: 6 }, { tipo: 'NAO_ENCONTRADO', qtd: 3 }, { tipo: 'ACIMA_DO_VENDIDO', qtd: 1 }],
		produtos: [
			{ produto: 7, descricao: ' Parafuso 6mm ', referencia: 'P6', qtd: 2, colaboradores: 1, pedidos: 2, ultima: '2026-11-02 10:00:00' },
			{ produto: 3, descricao: 'Bucha 8', referencia: '', qtd: 5, colaboradores: 2, pedidos: 3, ultima: '2026-11-01 09:00:00' },
			{ produto: 0, descricao: null, qtd: 3 },
		],
		produtosTipos: [{ produto: 3, tipo: 'FORA_DO_PEDIDO', qtd: 4 }, { produto: 3, tipo: 'ACIMA_DO_VENDIDO', qtd: 1 }, { produto: 7, tipo: 'FORA_DO_PEDIDO', qtd: 2 }],
		colabOcorrencias: [{ usuario: 2, nome: 'Carla', qtd: 8, ultima: '2026-11-02 10:00:00' }, { usuario: 3, nome: 'Rafael', qtd: 2 }],
		colabSessoes: [
			{ usuario: 2, nome: 'Carla', sessoes: 2, leituras: 32, ocorrencias: 8 },
			{ usuario: 3, nome: 'Rafael', sessoes: 1, leituras: 48, ocorrencias: 2 },
			{ usuario: 4, nome: 'Juliana', sessoes: 1, leituras: 10, ocorrencias: 0 },
		],
		diasOcorrencias: [{ dia: '2026-11-02', qtd: 7 }, { dia: '2026-11-01', qtd: 3 }],
		diasSessoes: [{ dia: '2026-11-01', leituras: 47, ocorrencias: 3 }, { dia: '2026-11-02', leituras: 43, ocorrencias: 7 }, { dia: '2026-10-31', leituras: 0, ocorrencias: 0 }],
	};

	test('totais e taxa geral', () => {
		const r = montarResumo(base);
		expect(r.totais).toEqual({ sessoes: 4, leituras: 90, ocorrencias: 10, tentativas: 100, taxa_erro: 10, media_por_sessao: 2.5 });
	});

	test('tipos ordenados pela quantidade, com o rótulo e o percentual', () => {
		const r = montarResumo(base);
		expect(r.por_tipo.map((t) => [t.tipo, t.rotulo, t.percentual])).toEqual([
			['FORA_DO_PEDIDO', 'Item fora do pedido', 60], ['NAO_ENCONTRADO', 'Código não encontrado', 30], ['ACIMA_DO_VENDIDO', 'Acima do vendido', 10],
		]);
	});

	test('ranking de produtos sem o código não encontrado, com a quebra por tipo', () => {
		const r = montarResumo(base);
		expect(r.produtos.map((p) => p.produto)).toEqual([3, 7]);
		expect(r.produtos[0]).toMatchObject({ descricao: 'Bucha 8', ocorrencias: 5, percentual: 50, colaboradores: 2, pedidos: 3 });
		expect(r.produtos[0].tipos).toEqual([
			{ tipo: 'FORA_DO_PEDIDO', rotulo: 'Item fora do pedido', qtd: 4 }, { tipo: 'ACIMA_DO_VENDIDO', rotulo: 'Acima do vendido', qtd: 1 },
		]);
		expect(r.produtos[1].descricao).toBe('Parafuso 6mm');
	});

	test('ranking de colaboradores: ocorrências, leituras e taxa; quem só teve sessão aparece com zero', () => {
		const r = montarResumo(base);
		expect(r.colaboradores.map((c) => [c.usuario, c.ocorrencias, c.leituras, c.taxa_erro])).toEqual([
			[2, 8, 32, 20], [3, 2, 48, 4], [4, 0, 10, 0],
		]);
	});

	test('com filtro só nas ocorrências, colaborador sem ocorrência sai do ranking', () => {
		const r = montarResumo({ ...base, filtrosSoOcorrencia: true });
		expect(r.colaboradores.map((c) => c.usuario)).toEqual([2, 3]);
		expect(r.filtros_so_ocorrencia).toBe(true);
	});

	test('limite dos rankings', () => {
		const r = montarResumo({ ...base, limite: 1 });
		expect(r.produtos).toHaveLength(1);
		expect(r.colaboradores).toHaveLength(1);
	});

	test('evolução por dia em ordem, juntando sessões e ocorrências', () => {
		const r = montarResumo(base);
		expect(r.evolucao).toEqual([
			{ dia: '2026-10-31', ocorrencias: 0, leituras: 0, taxa_erro: 0 },
			{ dia: '2026-11-01', ocorrencias: 3, leituras: 47, taxa_erro: 6 },
			{ dia: '2026-11-02', ocorrencias: 7, leituras: 43, taxa_erro: 14 },
		]);
	});

	test('sem dados', () => {
		const r = montarResumo();
		expect(r.totais).toEqual({ sessoes: 0, leituras: 0, ocorrencias: 0, tentativas: 0, taxa_erro: 0, media_por_sessao: 0 });
		expect(r.produtos).toEqual([]);
		expect(r.colaboradores).toEqual([]);
	});
});
