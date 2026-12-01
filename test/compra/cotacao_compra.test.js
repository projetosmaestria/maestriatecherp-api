const c = require('../../services/compras/cotacao_compra');

describe('Cotação de compra: prazos de pagamento', () => {
	test('lê prazos com barra, espaço ou vírgula', () => {
		expect(c.lerPrazos('30/60/90')).toEqual({ prazos: [30, 60, 90], erro: null });
		expect(c.lerPrazos(' 28 56 ')).toEqual({ prazos: [28, 56], erro: null });
		expect(c.lerPrazos('0')).toEqual({ prazos: [0], erro: null });
		expect(c.lerPrazos('')).toEqual({ prazos: [], erro: null });
	});

	test('recusa texto, fora de ordem, acima de 999 e mais de 24 parcelas', () => {
		expect(c.lerPrazos('30 dias').erro).toMatch(/números de dias/);
		expect(c.lerPrazos('60/30').erro).toMatch(/ordem crescente/);
		expect(c.lerPrazos('1000').erro).toMatch(/0 a 999/);
		expect(c.lerPrazos(Array.from({ length: 25 }, (_, i) => i + 1).join('/')).erro).toMatch(/24 parcelas/);
	});

	test('divide o total pelos prazos com a diferença na última parcela', () => {
		expect(c.parcelasPelosPrazos(100, [30, 60, 90], '2026-11-05')).toEqual([
			{ vencimento: '2026-12-05', valor: 33.33 },
			{ vencimento: '2027-01-04', valor: 33.33 },
			{ vencimento: '2027-02-03', valor: 33.34 },
		]);
	});

	test('sem prazos gera 1 parcela vencendo na data base, como o desktop', () => {
		expect(c.parcelasPelosPrazos(250.5, [], '2026-11-05')).toEqual([{ vencimento: '2026-11-05', valor: 250.5 }]);
		expect(c.parcelasPelosPrazos(0, [30], '2026-11-05')).toEqual([]);
	});
});

describe('Cotação de compra: mapa comparativo', () => {
	const itens = [
		{ produto: 1, descricao: 'Cimento', quantidade: 10 },
		{ produto: 2, descricao: 'Areia', quantidade: 3 },
		{ produto: 3, descricao: 'Brita', quantidade: 5 },
	];
	const fornecedores = [{ fornecedor: 10, nome: 'Alfa' }, { fornecedor: 20, nome: 'Beta' }, { fornecedor: 30, nome: 'Gama' }];
	const ofertas = [
		{ produto: 1, fornecedor: 10, preco: 30, desconto: 1, perc_ipi: 0, marcado: 'N' },
		{ produto: 1, fornecedor: 20, preco: 28, desconto: 0, perc_ipi: 5, marcado: 'S' }, // 29,40 com IPI
		{ produto: 1, fornecedor: 30, preco: 0, marcado: 'N' }, // não cotou
		{ produto: 2, fornecedor: 10, preco: 100, prazo_entrega_dias: 7, marcado: 'N' },
		{ produto: 2, fornecedor: 20, preco: 100, prazo_entrega_dias: 3, marcado: 'N' },
		{ produto: 2, fornecedor: 30, preco: 90, disponivel: 'N', marcado: 'N' }, // indisponível não vale
	];

	test('custo unitário considera desconto por unidade e IPI', () => {
		expect(c.custoUnitario({ preco: 28, desconto: 0, perc_ipi: 5 })).toBe(29.4);
		expect(c.custoUnitario({ preco: 30, desconto: 1, perc_ipi: 0 })).toBe(29);
	});

	test('destaca o menor preço e soma os totais por fornecedor', () => {
		const m = c.montarMapa({ itens, fornecedores, ofertas });
		expect(m.itens[0].ofertas[10].menor).toBe(true);
		expect(m.itens[0].ofertas[20].menor).toBe(false);
		expect(m.itens[0].vencedor).toBe(20);
		expect(m.itens[1].ofertas[10].menor && m.itens[1].ofertas[20].menor).toBe(true); // empate
		expect(m.itens[1].ofertas[30].cotado).toBe(false);
		expect(m.itens[2].cotacoes).toBe(0);
		expect(m.total_menor).toBe(590); // 29 x 10 + 100 x 3
		expect(m.total_escolhido).toBe(294); // 29,40 x 10
		const gama = m.fornecedores.find((f) => f.fornecedor === 30);
		expect(gama.itens_indisponiveis).toBe(1);
		expect(gama.itens_nao_cotados).toBe(2);
		expect(m.itens_sem_cotacao).toBe(1);
	});

	test('marcar menores preços: menor custo e, no empate, o menor prazo', () => {
		const m = c.montarMapa({ itens, fornecedores, ofertas });
		expect(c.menoresPrecos(m).map(({ produto, fornecedor }) => ({ produto, fornecedor }))).toEqual([{ produto: 1, fornecedor: 10 }, { produto: 2, fornecedor: 20 }, { produto: 3, fornecedor: null }]);
		expect(c.menoresPrecos(m)[0]).toMatchObject({ tipo: 'P', chave: 'P:1' });
	});

	test('agrupa os vencedores por fornecedor; zero só bloqueia quando é o vencedor', () => {
		const comVencedores = ofertas.map((o) => ({ ...o, marcado: (o.produto === 1 && o.fornecedor === 10) || (o.produto === 2 && o.fornecedor === 10) ? 'S' : 'N' }));
		const m = c.montarMapa({ itens, fornecedores, ofertas: comVencedores });
		const { grupos, problemas } = c.gruposParaOrcamento(m);
		expect(problemas).toEqual([]);
		expect(grupos).toHaveLength(1);
		expect(grupos[0].fornecedor).toBe(10);
		expect(grupos[0].itens.map((i) => i.item.produto)).toEqual([1, 2]);

		const zerado = c.montarMapa({ itens, fornecedores, ofertas: ofertas.map((o) => ({ ...o, marcado: o.produto === 1 && o.fornecedor === 30 ? 'S' : 'N' })) });
		expect(c.gruposParaOrcamento(zerado).problemas[0]).toMatch(/não informou o preço/);
	});

	test('item escolhido para dois fornecedores (cotação antiga do desktop) impede gerar', () => {
		const duplo = ofertas.map((o) => ({ ...o, marcado: o.produto === 2 && o.fornecedor !== 30 ? 'S' : 'N' }));
		const m = c.montarMapa({ itens, fornecedores, ofertas: duplo });
		const r = c.gruposParaOrcamento(m);
		expect(r.grupos).toHaveLength(0);
		expect(r.problemas[0]).toMatch(/mais de um fornecedor/);
	});

	test('gerar para um fornecedor só considera os itens dele', () => {
		const marcados = ofertas.map((o) => ({ ...o, marcado: (o.produto === 1 && o.fornecedor === 20) || (o.produto === 2 && o.fornecedor === 10) ? 'S' : 'N' }));
		const m = c.montarMapa({ itens, fornecedores, ofertas: marcados });
		const r = c.gruposParaOrcamento(m, { fornecedores: [20] });
		expect(r.grupos.map((g) => g.fornecedor)).toEqual([20]);
		expect(r.grupos[0].itens).toHaveLength(1);
	});
});
