const r = require('../../services/vendas/gestao_vendas/dashboard_regras');

const hoje = new Date(2026, 11, 5); // sábado, 05/12/2026

describe('Dashboard da Gestão de Vendas: mês e dias', () => {
	test('mês vazio é o corrente; não aceita mês futuro nem formato inválido', () => {
		expect(r.mes('', hoje)).toEqual({ mes: '2026-12', de: '2026-12-01', ate: '2026-12-31', corrente: true });
		expect(r.mes('2026-02', hoje)).toMatchObject({ de: '2026-02-01', ate: '2026-02-28', corrente: false });
		expect(() => r.mes('2027-01', hoje)).toThrow('mês corrente ou um mês anterior');
		expect(() => r.mes('12/2026', hoje)).toThrow('formato');
	});

	test('dias úteis, trabalhados e restantes', () => {
		// Dezembro/2026: 23 dias úteis; até sábado dia 5: 4 (1 a 4)
		expect(r.diasDoMes(r.mes('2026-12', hoje), hoje)).toEqual({ total: 31, uteis: 23, trabalhados: 4, restantes: 19 });
		// Mês passado: todos trabalhados
		expect(r.diasDoMes(r.mes('2026-11', hoje), hoje)).toEqual({ total: 30, uteis: 21, trabalhados: 21, restantes: 0 });
	});
});

describe('Dashboard da Gestão de Vendas: classificação da carteira', () => {
	const linhas = [
		{ codigo: 1, rede: 0, ultima: '2026-11-20', dias: 15 }, // ativo direto
		{ codigo: 2, rede: 0, ultima: '2025-01-10', dias: 700 }, // inativo
		{ codigo: 3, rede: 0, ultima: '1899-12-30', dias: 46000 }, // nunca
		{ codigo: 4, rede: 9, ultima: '2026-12-01', dias: 4 }, // ativo da rede 9
		{ codigo: 5, rede: 9, ultima: '0000-00-00', dias: null }, // nunca, mas rede com ativo → ativo
		{ codigo: 6, rede: 7, ultima: '2024-05-01', dias: 900 }, // inativo da rede 7
		{ codigo: 7, rede: 7, ultima: null, dias: null }, // nunca, rede com inativo → inativo
		{ codigo: 8, rede: 5, ultima: null, dias: null }, // rede só com quem nunca comprou → nunca
	];
	test('ativos até o prazo, inativos depois, nunca sem data; a rede/grupo puxa para ativo ou inativo', () => {
		const c = r.classificar(linhas, 121);
		expect(Object.fromEntries(c)).toEqual({ 1: 'A', 2: 'I', 3: 'N', 4: 'A', 5: 'A', 6: 'I', 7: 'I', 8: 'N' });
		expect(r.contar(c)).toEqual({ A: 3, I: 3, N: 2 });
	});
	test('prazo zero: só quem comprou hoje é ativo', () => {
		const c = r.classificar([{ codigo: 1, rede: 0, ultima: '2026-12-05', dias: 0 }, { codigo: 2, rede: 0, ultima: '2026-12-04', dias: 1 }], 0);
		expect(Object.fromEntries(c)).toEqual({ 1: 'A', 2: 'I' });
	});
});

describe('Dashboard da Gestão de Vendas: vendas', () => {
	const dias = { total: 30, uteis: 21, trabalhados: 10, restantes: 11 };
	test('médias por dia trabalhado e estimado (média × dias úteis) abaixo da meta', () => {
		expect(r.medias({ vendas: 100, pedidos: 50, meta: 260 }, dias)).toEqual({ media_dia: 10, media_pedidos: 5, estimado: 210, meta: 260, estimado_abaixo_meta: true });
		expect(r.medias({ vendas: 0, pedidos: 0, meta: 0 }, { ...dias, trabalhados: 0 })).toMatchObject({ media_dia: 0, estimado: 0, estimado_abaixo_meta: false });
	});
	test('mínimo pela meta só com o parâmetro "proporcional à meta" e meta cadastrada; senão o fixo', () => {
		const m = r.mes('2026-11', hoje);
		expect(r.minimo({ meta: 260, p: { tipo_minimo: 'CADASTRO_METAS', valor_minimo: 50 } }, m, hoje)).toEqual({ valor: 260, pela_meta: true });
		expect(r.minimo({ meta: 0, p: { tipo_minimo: 'CADASTRO_METAS', valor_minimo: 50 } }, m, hoje)).toEqual({ valor: 50, pela_meta: false });
		// Mês corrente: proporcional aos dias úteis decorridos (5 de 23 contando hoje, sábado, como no Ranqueamento)
		const dez = r.mes('2026-12', hoje);
		expect(r.minimo({ meta: 0, p: { tipo_minimo: 'FIXO', valor_minimo: 230 } }, dez, hoje).valor).toBe(40);
	});
	test('gráfico acumula o realizado e a meta por dia do mês, até hoje no mês corrente', () => {
		const dez = r.mes('2026-12', hoje);
		const g = r.grafico(new Map([['2026-12-01', 10], ['2026-12-03', 5.5]]), 310, dez, hoje);
		expect(g).toHaveLength(5);
		expect(g.map((p) => p.realizado)).toEqual([10, 10, 15.5, 15.5, 15.5]);
		expect(g[4]).toEqual({ data: '2026-12-05', dia: 5, realizado: 15.5, meta: 50 });
	});
	test('ordem da carteira: só campos conhecidos; padrão pelo último contato', () => {
		expect(r.ordem(JSON.stringify([{ campo: 'ultima_compra', ordem: 'desc' }]))).toEqual({ campo: 'ultima_compra', direcao: 'desc' });
		expect(r.ordem(JSON.stringify([{ campo: 'x; DROP', ordem: 'desc' }]))).toEqual({ campo: 'ultimo_contato', direcao: 'asc' });
		expect(r.ordem('{')).toEqual({ campo: 'ultimo_contato', direcao: 'asc' });
		expect(r.palavras('  joão   da silva ')).toEqual(['joão', 'da', 'silva']);
	});
});
