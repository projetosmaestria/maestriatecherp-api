/*
 * Comissão marketplace do pedido (services/vendas/comissao_marketplace.js, controllers/vendas/comissao_marketplace.js) e
 * canal na Lucratividade de pedidos (controllers/vendas/lucratividade_vendas.js), sem banco: as duas fontes (regra /
 * planilha do desktop e planilha importada na web), a prioridade da planilha, o custo por quantidade × custo médio,
 * a margem e o filtro/visão de canal. Valores dos exemplos: pedidos reais conferidos por SELECT (dp e tridalbike).
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
const db = require('../../databases/sq_principal');
const mktp = require('../../services/vendas/comissao_marketplace');

const semEspacos = (s) => String(s).replace(/\s+/g, ' ');
const linha = (d, comp) => d.detalhes.find((l) => l.componente === comp);

describe('demonstrativo: planilha importada na web (marketplace_movimento)', () => {
	test('dp 337262: venda 104,90, tarifa −12,59, frete −16,85, custo 47,75 → resultado 27,71 (= crédito 75,46 − custo)', () => {
		const d = mktp.montarDemonstrativo({
			pedido: { total_produtos: 104.9, desc_prod: 0, total_ipi: 0, valor_frete: 0, valor_frete_api: 0, marketplace: 'S' },
			mk: { pedido: 1, w_linhas: 1, w_bruto: 104.9, w_credito: 75.46, w_comissao: -12.59, w_frete: -16.85, w_parcelamento: 0, w_impostos: 0, w_cupom: 0 },
			custo: 47.75,
		});
		expect(d.total_pedido).toBe(104.9);
		expect(linha(d, 'comissao')).toMatchObject({ valor: -12.59, origem: 'planilha_web', dc: 'D', conta: true });
		expect(linha(d, 'frete')).toMatchObject({ valor: -16.85, origem: 'planilha_web' });
		expect(linha(d, 'parcelamento')).toBeUndefined(); // zero sem previsto não aparece
		expect(d.resumo.resultado).toBe(27.71);
		expect(d.resumo.resultado + 47.75).toBeCloseTo(75.46, 2);
		expect(d.resumo.margem).toBe(26.42);
		expect(d.fontes.planilha_web).toBe(2);
	});

	test('dp 336448: cupom do vendedor já dado como desconto no pedido não é somado de novo', () => {
		const d = mktp.montarDemonstrativo({
			pedido: { total_produtos: 249, desc_prod: 10, total_ipi: 0, valor_frete: 0, valor_frete_api: 0, marketplace: 'S' },
			mk: { pedido: 1, w_linhas: 1, w_bruto: 249, w_credito: 187.16, w_comissao: -26.29, w_frete: -25.55, w_cupom: -10 },
			custo: 136.98,
		});
		expect(d.total_pedido).toBe(239);
		expect(linha(d, 'cupom')).toMatchObject({ valor: -10, conta: false });
		expect(linha(d, 'diferenca')).toBeUndefined();
		expect(d.resumo.resultado).toBe(50.18); // 187,16 − 136,98
		expect(d.resumo.margem).toBe(21);
	});

	test('bruto do marketplace diferente do pedido sem cupom: linha de diferença', () => {
		const d = mktp.montarDemonstrativo({
			pedido: { total_produtos: 100, desc_prod: 0, valor_frete: 0 },
			mk: { pedido: 1, w_linhas: 1, w_bruto: 110, w_comissao: -11, w_frete: 0, w_cupom: 0 },
			custo: 0,
		});
		expect(linha(d, 'diferenca')).toMatchObject({ valor: 10, dc: 'C', origem: 'planilha_web' });
		expect(d.resumo.resultado).toBe(99);
	});
});

describe('demonstrativo: regra e planilha do desktop (comissao_marketplace)', () => {
	test('tridalbike 43150: comissão da regra 70,96, frete real 73,45 sem frete do canal, custo 766,31', () => {
		const d = mktp.montarDemonstrativo({
			pedido: { total_produtos: 622, desc_prod: 5, total_ipi: 0, valor_frete: 0, valor_frete_api: 73.45, marketplace: 'S' },
			mk: { pedido: 43150, d_linhas: 1, r_comissao: -70.96 },
			custo: 766.31095,
		});
		expect(d.total_pedido).toBe(617);
		expect(linha(d, 'comissao')).toMatchObject({ valor: -70.96, origem: 'regra' });
		expect(d.frete).toEqual({ real: 73.45, canal: 0, empresa: 73.45, empresa_dc: 'C' });
		expect(linha(d, 'frete_pagar')).toMatchObject({ valor: -73.45, dc: 'D' });
		expect(linha(d, 'custo').valor).toBe(-766.31);
		expect(d.resumo.resultado).toBe(-293.72);
		expect(d.resumo.margem).toBe(-47.6);
	});

	test('planilha do desktop vale sobre a regra, que aparece como previsto', () => {
		const d = mktp.montarDemonstrativo({
			pedido: { total_produtos: 200, valor_frete: 20, valor_frete_api: 30 },
			mk: { pedido: 1, d_linhas: 4, r_comissao: -24, p_comissao: -26.5, r_frete: -10, p_frete: -12 },
			custo: 100,
		});
		expect(linha(d, 'comissao')).toMatchObject({ valor: -26.5, origem: 'planilha_desktop', previsto: -24 });
		expect(linha(d, 'comissao').observacao).toMatch(/Previsto pela regra/);
		// Frete: canal 12, real 30 → empresa paga 18
		expect(d.frete).toMatchObject({ real: 30, canal: 12, empresa: 18 });
		expect(d.resumo.resultado).toBe(220 - 26.5 - 12 - 18 - 100);
	});

	test('planilha importada na web vale sobre a do desktop (não soma duas vezes) e sobre a regra', () => {
		const v = mktp.valorContado(mktp.COMPONENTES[0], { w_comissao: -30, p_comissao: -29, r_comissao: -25 });
		expect(v).toEqual({ valor: -30, origem: 'planilha_web', previsto: -25, ignorado: { valor: -29, origem: 'planilha_desktop' } });
		const d = mktp.montarDemonstrativo({ pedido: { total_produtos: 100 }, mk: { w_linhas: 1, d_linhas: 2, w_comissao: -30, p_comissao: -29, r_comissao: -25 }, custo: 0 });
		expect(d.resumo.comissoes).toBe(-30);
		expect(linha(d, 'comissao').observacao).toMatch(/não somado/);
	});

	test('lançamento manual do desktop (tipo de lançamento sem conciliação)', () => {
		expect(mktp.valorContado(mktp.COMPONENTES[0], { m_comissao: -5, r_comissao: -4 })).toMatchObject({ valor: -5, origem: 'manual', previsto: -4 });
	});

	test('pedido sem marketplace e sem dados', () => {
		const d = mktp.montarDemonstrativo({ pedido: { total_produtos: 50, marketplace: 'N' }, mk: {}, custo: 20 });
		expect(d.marketplace).toBe(false);
		expect(d.tem_dados).toBe(false);
		expect(d.resumo.resultado).toBe(30);
	});
});

describe('SQL das fontes', () => {
	test('sinal da linha do desktop: regra é débito; planilha e manual pelo tipo de lançamento', () => {
		const sql = semEspacos(mktp.sqlDesktop({ pri: 'x_principal', pedidos: 'cm.PEDIDO_ID = :codigo' }));
		expect(sql).toContain("IF(tl.TIPO_VALOR = 'DEBITO', -ABS(cm.VALOR_COMISSAO), ABS(cm.VALOR_COMISSAO)), -cm.VALOR_COMISSAO)");
		expect(sql).toContain("cm.TIPO = 'PRODUTO'");
		expect(sql).toContain('AS r_comissao');
		expect(sql).toContain('AS p_frete');
		expect(sql).toContain('IFNULL(cm.CONCILIACAO_FINANCEIRO_MKTP_ID, 0) > 0');
	});

	test('web: pelo PEDIDO_ID conciliado ou pelo pedido externo ainda não conciliado; sem reservas, saques e saldo', () => {
		const sql = semEspacos(mktp.sqlWeb({ pri: 'x_principal', pedidos: 'o2.CODIGO = :codigo' }));
		expect(sql).toContain('o2.CODIGO = m.PEDIDO_ID');
		expect(sql).toContain("o2.PEDIDO_PARCEIRO_PRECODE = m.PEDIDO_EXTERNO WHERE m.FONTE = 'LIBERACAO'");
		expect(sql).toContain('m.PEDIDO_ID IS NULL');
		expect(sql).toContain("m.TIPO NOT IN ('reserva', 'saque', 'saldo')");
		expect(sql).toContain('SUM(w.TARIFA_MARKETPLACE) AS w_comissao');
	});

	test('valor contado em SQL na mesma prioridade (web, desktop, regra)', () => {
		const c = mktp.COMPONENTES.find((x) => x.chave === 'frete');
		const sql = semEspacos(mktp.sqlContado(c));
		expect(sql.indexOf('mk.w_frete')).toBeLessThan(sql.indexOf('mk.p_frete'));
		expect(sql.indexOf('mk.p_frete')).toBeLessThan(sql.indexOf('mk.r_frete'));
	});

	test('frete na Lucratividade como o quadro FRETE: frete do cliente − canal − (frete real − canal) quando há frete real', () => {
		const ef = semEspacos(mktp.sqlEfeitos().frete);
		expect(ef).toContain('IFNULL(o.VALOR_FRETE, 0) +');
		expect(ef).toContain('IF(IFNULL(o.VALOR_FRETE_API, 0) > 0, GREATEST(o.VALOR_FRETE_API +');
		// Equivalência com o demonstrativo (mesma fórmula em JS)
		const freteSql = (cliente, comp, api) => cliente + comp - (api > 0 ? Math.max(api + comp, 0) : 0);
		const d = mktp.montarDemonstrativo({ pedido: { total_produtos: 200, valor_frete: 20, valor_frete_api: 30 }, mk: { d_linhas: 1, p_frete: -12 }, custo: 0 });
		expect(20 + d.resumo.frete).toBeCloseTo(freteSql(20, -12, 30), 2);
	});
});

describe('controller do demonstrativo', () => {
	beforeEach(() => db.query.mockReset());

	test('custo = SUM(QUANTIDADE × CUSTO_MEDIO) dos itens (o desktop somava só o custo unitário) e mensagem sem marketplace', async () => {
		const ctrl = require('../../controllers/vendas/comissao_marketplace');
		db.query.mockImplementation(async (sql) => {
			if (sql.includes('information_schema.TABLES')) return [{ t: 'comissao_marketplace' }, { t: 'marketplace_movimento' }];
			if (sql.includes('FROM teste_principal.cad_orca o')) return [{ codigo: 9, marketplace: 'N', total_produtos: 100, desc_prod: 0, total_ipi: 0, valor_frete: 0, valor_frete_api: 0, cliente: 'Cliente', intermediador: null }];
			if (sql.includes('pro_orca')) return [{ custo: 40, itens: 2 }];
			return [];
		});
		const d = await ctrl.demonstrativo(9);
		const sqlCusto = db.query.mock.calls.map((c) => c[0]).find((s) => s.includes('pro_orca'));
		expect(semEspacos(sqlCusto)).toContain('SUM(p.QUANTIDADE * p.CUSTO_MEDIO)');
		expect(d.resumo.custo).toBe(-40);
		expect(d.sem_dados).toBe(true);
		expect(d.mensagem).toMatch(/não é de marketplace/);
	});
});

describe('canal na Lucratividade de pedidos', () => {
	const lv = require('../../controllers/vendas/lucratividade_vendas').interno;
	const ctx = () => ({ escopo: 'todos', filiais: null, tabelasMktp: { comissao: true, tipos: true, web: true }, replacements: { ini: '2026-11-01', fim: '2026-11-30' } });

	test('filtro: venda direta, marketplace (todos) e um marketplace pelo intermediador', () => {
		expect(semEspacos(lv.base(ctx(), { canal: 'direta' }))).toContain("NOT (IFNULL(o.MARKETPLACE, 'N') = 'S')");
		const c = ctx();
		const sql = semEspacos(lv.base(c, { canal: 'M1735' }));
		expect(sql).toContain('= :canal_intermediador');
		expect(c.replacements.canal_intermediador).toBe(1735);
		expect(semEspacos(lv.base(ctx(), {}))).toContain('LEFT JOIN teste_principal.cad_orca o ON o.CODIGO = nf.PEDIDO');
	});

	test('visão Canais e colunas de comissões e resultado nas visões de notas e itens', () => {
		expect(lv.VISOES.canais.agrupar).toContain("CONCAT('M'");
		for (const v of ['itens', 'notas', 'canais']) {
			expect(lv.VISOES[v].ordem).toEqual(expect.arrayContaining(['comissoes', 'resultado_mktp', 'margem_mktp']));
		}
		expect(lv.VISOES.itens.campos).toContain('AS resultado_mktp');
		// Devolução não leva valores do marketplace (rateio 0) e o rateio é pelo líquido do item ÷ produtos do pedido
		expect(semEspacos(lv.VISOES.itens.campos)).toContain('NULLIF(o.TOTAL_PRODUTOS - o.DESC_PROD, 0)');
	});

	test('sem as tabelas de comissão no banco: tabela vazia com as mesmas colunas', () => {
		const sql = lv.base({ ...ctx(), tabelasMktp: {} }, {});
		expect(sql).toContain('WHERE 1 = 0');
		expect(sql).toContain('NULL AS w_comissao');
	});
});
