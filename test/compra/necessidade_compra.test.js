const n = require('../../services/compras/necessidade_compra');

// Fórmula do estoque real como a da engepad (sem o "comprado"): estoque + montagem − venda + transf. entrada − transf. saída
const FORMULA = {
	componentes: [
		{ chave: 'estoque_geral', nome: 'Estoque atual', sinal: 1, ativo: true },
		{ chave: 'compra', nome: 'Pedido de compra', sinal: 1, ativo: false },
		{ chave: 'venda', nome: 'Pedido de venda', sinal: -1, ativo: true },
		{ chave: 'transferencia_entrada', nome: 'Transferência a receber', sinal: 1, ativo: true },
	],
};
const MESES = ['2026-08', '2026-09', '2026-10'];
const base = (extra = {}) => ({
	consumo: { '2026-08': 0, '2026-09': 0, '2026-10': 0 }, meses: MESES, componentes: { estoque_geral: 0 }, formula: FORMULA,
	unidadeCompra: { sigla: 'UN', fator: 1, fracionavel: true }, unidadeBase: 'UN', opcoes: { dias: 30, seguranca: 0 }, casas: 4, ...extra,
});

describe('Necessidade de compra: opções e meses completos', () => {
	test('padrões e limites das opções da tela', () => {
		expect(n.opcoes({})).toEqual({ meses: 3, dias: 30, seguranca: 0, acertos: false });
		expect(n.opcoes({ meses: '40', dias: '900', seguranca: '-5', acertos: 'S' })).toEqual({ meses: 12, dias: 365, seguranca: 0, acertos: true });
		expect(n.opcoes({ meses: '0', seguranca: '12,5' })).toMatchObject({ meses: 1, seguranca: 12.5 });
	});

	test('o mês corrente (incompleto) fica de fora', () => {
		expect(n.mesesCompletos('2026-11-12', 3)).toEqual({ meses: ['2026-08', '2026-09', '2026-10'], inicio: '2026-08-01', fim: '2026-10-31' });
		// Virada de ano e fevereiro
		expect(n.mesesCompletos('2026-03-01', 2)).toEqual({ meses: ['2026-01', '2026-02'], inicio: '2026-01-01', fim: '2026-02-28' });
		expect(n.mesesCompletos('2027-01-05', 1)).toEqual({ meses: ['2026-12'], inicio: '2026-12-01', fim: '2026-12-31' });
	});

	test('mês sem movimento conta zero na média', () => {
		const c = n.consumoMensal({ '2026-08': 30, '2026-10': 60 }, MESES);
		expect(c.meses.map((m) => m.quantidade)).toEqual([30, 0, 60]);
		expect(c.media).toBe(30);
		expect(c.diario).toBe(1);
	});

	test('devolução subtrai o consumo e a média nunca fica negativa', () => {
		// saídas 50 − devoluções 20 no mês = 30 (o controller manda o líquido por mês)
		expect(n.consumoMensal({ '2026-08': 50 - 20, '2026-09': 0, '2026-10': 0 }, MESES).media).toBe(10);
		const negativo = n.consumoMensal({ '2026-08': -12, '2026-09': 3 }, MESES);
		expect(negativo.meses[0].quantidade).toBe(-12);
		expect(negativo.media).toBe(0);
	});
});

describe('Necessidade de compra: a conta', () => {
	test('sobra de estoque não vira necessidade (o caso do desktop: estoque 10, consumo 4/mês)', () => {
		const r = n.calcular(base({ consumo: { '2026-08': 4, '2026-09': 4, '2026-10': 4 }, componentes: { estoque_geral: 10 } }));
		expect(r.alvo.valor).toBe(4);       // 4/30 por dia × 30 dias
		expect(r.disponivel.valor).toBe(10);
		expect(r.falta).toBe(0);
		expect(r.sugestao.quantidade).toBe(0);
	});

	test('falta = alvo − disponível, com o pedido de venda reservando', () => {
		const r = n.calcular(base({ consumo: { '2026-08': 30, '2026-09': 30, '2026-10': 30 }, componentes: { estoque_geral: 20, venda: 5 } }));
		expect(r.disponivel.valor).toBe(15);
		expect(r.alvo.valor).toBe(30);
		expect(r.falta).toBe(15);
		expect(r.sugestao).toEqual({ quantidade: 15, base: 15, lote_economico: false });
	});

	test('unidade de compra com fator: 37 UN numa caixa de 12 → 4 CX = 48 UN', () => {
		const r = n.calcular(base({ minimoProduto: 37, unidadeCompra: { sigla: 'CX', fator: 12, fracionavel: true } }));
		expect(r.falta).toBe(37);
		expect(r.sugestao).toEqual({ quantidade: 4, base: 48, lote_economico: false });
		expect(n.explicar(r).find((p) => p.chave === 'comprar').origem).toMatch(/4 CX = 48 UN/);
	});

	test('fracionável × inteiro na unidade de fator 1', () => {
		expect(n.sugerir({ falta: 2.31, fator: 1, fracionavel: true, casas: 1 })).toMatchObject({ quantidade: 2.4 });
		expect(n.sugerir({ falta: 2.31, fator: 1, fracionavel: true, casas: 4 })).toMatchObject({ quantidade: 2.31 });
		expect(n.sugerir({ falta: 2.31, fator: 1, fracionavel: false })).toMatchObject({ quantidade: 3 });
		expect(n.sugerir({ falta: 3, fator: 1, fracionavel: false })).toMatchObject({ quantidade: 3 });
	});

	test('lote econômico só quando há falta', () => {
		expect(n.sugerir({ falta: 0, loteEconomico: 50 })).toEqual({ quantidade: 0, base: 0, lote_economico: false });
		expect(n.sugerir({ falta: 7, loteEconomico: 50, fracionavel: false })).toEqual({ quantidade: 50, base: 50, lote_economico: true });
		expect(n.sugerir({ falta: 70, loteEconomico: 50, fracionavel: false })).toMatchObject({ quantidade: 70, lote_economico: false });
		// Lote em unidade base convertido para a caixa
		expect(n.sugerir({ falta: 5, fator: 12, loteEconomico: 30 })).toEqual({ quantidade: 3, base: 36, lote_economico: true });
	});

	test('estoque máximo é o teto do estoque alvo, não da compra', () => {
		const r = n.calcular(base({ consumo: { '2026-08': 300, '2026-09': 300, '2026-10': 300 }, maximo: 120, componentes: { estoque_geral: 100 } }));
		expect(r.alvo.valor).toBe(120);
		expect(r.alvo.limitado_maximo).toBe(true);
		expect(r.falta).toBe(20);
	});

	test('mínimo do setor vale só com um setor escolhido', () => {
		expect(n.minimoEfetivo({ minimoProduto: 10, minimoSetor: 25, umSetor: true })).toEqual({ valor: 25, origem: 'setor' });
		expect(n.minimoEfetivo({ minimoProduto: 10, minimoSetor: 25, umSetor: false })).toEqual({ valor: 10, origem: 'produto' });
		expect(n.minimoEfetivo({ minimoProduto: 10, minimoSetor: 0, umSetor: true })).toEqual({ valor: 10, origem: 'produto' });
		const r = n.calcular(base({ minimoProduto: 10, minimoSetor: 25, umSetor: true, componentes: { estoque_geral: 5 } }));
		expect(r.falta).toBe(20);
	});

	test('segurança % aumenta o alvo', () => {
		const r = n.calcular(base({ consumo: { '2026-08': 30, '2026-09': 30, '2026-10': 30 }, opcoes: { dias: 30, seguranca: 20 } }));
		expect(r.alvo.valor).toBe(36);
	});

	test('a receber de compras entra à parte quando a fórmula não tem e a empresa conta (CONSID_COMPRAS)', () => {
		const dados = base({ minimoProduto: 50, componentes: { estoque_geral: 10, compra: 30 } });
		expect(n.calcular(dados).falta).toBe(40);
		const r = n.calcular({ ...dados, considerarCompras: true });
		expect(r.falta).toBe(10);
		expect(r.disponivel.partes.find((p) => p.chave === 'compra')).toMatchObject({ valor: 30, extra: true });
		// Fórmula que já tem o "comprado": não conta duas vezes
		const comCompra = { componentes: FORMULA.componentes.map((c) => (c.chave === 'compra' ? { ...c, ativo: true } : c)) };
		expect(n.calcular({ ...dados, formula: comCompra, considerarCompras: true }).disponivel.valor).toBe(40);
	});
});

describe('Necessidade de compra: sem arredondar nos passos intermediários', () => {
	// O cimento do demo: 125, 118 e 121 sacos; prazo 6 + 30 dias para cobrir; 70 sacos disponíveis.
	// Com a média arredondada em 4 casas antes de dividir e multiplicar, o alvo saía 145,5999 e a falta 75,5999.
	const cimento = (extra = {}) => base({
		consumo: { '2026-08': 125, '2026-09': 118, '2026-10': 121 }, prazo: { historico: [6, 6, 6, 6, 6] },
		componentes: { estoque_geral: 70 }, unidadeCompra: { sigla: 'SC', fator: 1, fracionavel: false }, unidadeBase: 'SC', ...extra,
	});

	test('estoque alvo 145,6 e falta 75,6 exatos; compra 76 sacos', () => {
		const r = n.calcular(cimento());
		expect(r.cobertura).toBe(36);
		expect(r.alvo.valor).toBe(145.6);
		expect(r.alvo.pela_cobertura).toBe(145.6);
		expect(r.falta).toBe(75.6);
		expect(r.sugestao).toEqual({ quantidade: 76, base: 76, lote_economico: false });
		const passos = n.explicar(r);
		expect(passos.find((p) => p.chave === 'consumo').valor).toBe(121.3333);
		expect(passos.find((p) => p.chave === 'alvo').valor).toBe(145.6);
	});

	test('a média e o consumo diário não são arredondados (o arredondamento fica na apresentação)', () => {
		const c = n.consumoMensal({ '2026-08': 125, '2026-09': 118, '2026-10': 121 }, MESES);
		expect(c.media).toBeCloseTo(364 / 3, 10);
		expect(c.diario).toBeCloseTo(364 / 90, 10);
		// Convertido para uma unidade de fator 3 só no fim: 26,6 ÷ 3 = 8,8667 (com o passo arredondado saía 8,8666)
		const r = n.calcular(cimento({ consumo: { '2026-08': 26.6, '2026-09': 26.6, '2026-10': 26.6 }, prazo: {} }));
		expect(Math.round((r.alvo.valor / 3) * 1e4) / 1e4).toBe(8.8667);
	});
});

describe('Necessidade de compra: prazo do fornecedor', () => {
	test('mediana dos dias entre o pedido e a entrada da nota', () => {
		expect(n.prazoFornecedor({ historico: [10, 2, 30], cadastro: 5 })).toEqual({ dias: 10, origem: 'historico', pedidos: 3 });
		expect(n.prazoFornecedor({ historico: [4, 8, 10, 30] })).toEqual({ dias: 9, origem: 'historico', pedidos: 4 });
	});

	test('sem histórico vale o cadastro; sem os dois, zero; dias negativos ficam de fora', () => {
		expect(n.prazoFornecedor({ historico: [], cadastro: 15 })).toEqual({ dias: 15, origem: 'cadastro', pedidos: 0 });
		expect(n.prazoFornecedor({ historico: [-3], cadastro: 0 })).toEqual({ dias: 0, origem: 'sem', pedidos: 0 });
		expect(n.prazoFornecedor({})).toEqual({ dias: 0, origem: 'sem', pedidos: 0 });
	});

	test('o prazo soma na cobertura e aparece na explicação com a origem', () => {
		const r = n.calcular(base({ consumo: { '2026-08': 30, '2026-09': 30, '2026-10': 30 }, prazo: { historico: [10, 10, 12] } }));
		expect(r.cobertura).toBe(40);
		expect(r.alvo.valor).toBe(40);
		const passo = n.explicar(r).find((p) => p.chave === 'prazo');
		expect(passo).toMatchObject({ valor: 10, origem: 'mediana de 3 entregas nos últimos 12 meses' });
	});
});
