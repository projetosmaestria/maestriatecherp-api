/*
 * Devoluções de venda nos painéis de vendas do CRM e BI (controllers/vendas/devolucoes_bi.js): critério da
 * transação, sinal das somas, ranking só com o líquido positivo e a Segmentação de grade descontando a devolução
 * (caso da Cloa: 80 unidades vendidas − 8 devolvidas = 72), sem banco.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
const db = require('../../databases/sq_principal');
const dev = require('../../controllers/vendas/devolucoes_bi');
const grades = require('../../controllers/vendas/grades_vendas');
const baseFat = require('../../controllers/vendas/base_faturamento');

const semEspacos = (s) => String(s).replace(/\s+/g, ' ');

describe('critério da devolução de venda (como o relatório Vendas/Custos/Lucros do desktop)', () => {
	test('devolução = transação TIPO D com ENT_SAI E; entra com ou sem Gerar BI', () => {
		expect(dev.DEVOLUCAO()).toBe("(t.TIPO = 'D' AND t.ENT_SAI = 'E')");
		const sql = semEspacos(dev.TRANSACAO());
		expect(sql).toContain("((IFNULL(t.GERAR_BI, 'N') = 'S' AND NOT (t.TIPO = 'D' AND t.ENT_SAI = 'E')) OR ((t.TIPO = 'D' AND t.ENT_SAI = 'E') AND NOT EXISTS");
		expect(dev.TRANSACAO('ta')).toContain("ta.TIPO = 'D' AND ta.ENT_SAI = 'E'");
	});

	test('chamado 52519: devolução de venda que não entra (ex.: venda entre lojas sem Gerar BI) fica de fora', () => {
		const sql = semEspacos(dev.TRANSACAO());
		// A venda devolvida (NF_DEVOLVIDA) precisa ser de transação com Gerar BI; sem a nota de origem, a devolução entra
		expect(sql).toContain('FROM teste_principal.cad_nf nf_dev JOIN teste_principal.transacoes ot_dev ON ot_dev.CODIGO = nf_dev.TRANSACAO AND ot_dev.FILIAL = nf_dev.FILIAL');
		expect(sql).toContain("WHERE IFNULL(nf.NF_DEVOLVIDA, 0) > 0 AND nf_dev.CODIGO = nf.NF_DEVOLVIDA AND NOT (IFNULL(ot_dev.GERAR_BI, 'N') = 'S')");
		// Outra regra de venda (relatório de custos com todas as transações de venda) vale também para a origem
		const todas = semEspacos(dev.TRANSACAO('t', 'n2', (ot) => `(${ot}.TIPO = 'V')`));
		expect(todas).toContain("(((t.TIPO = 'V') AND NOT");
		expect(todas).toContain("nf_dev.CODIGO = n2.NF_DEVOLVIDA AND NOT ((ot_dev.TIPO = 'V'))");
	});

	test('a regra em JS equivalente ao SQL: remessa/retorno de industrialização e devolução de compra ficam de fora', () => {
		// Mesma condição do SQL, aplicada às transações da Cloa
		const entra = (t) => t.GERAR_BI === 'S' || (t.TIPO === 'D' && t.ENT_SAI === 'E');
		const ehDevolucao = (t) => t.TIPO === 'D' && t.ENT_SAI === 'E';
		const transacoes = {
			venda: { TIPO: 'V', ENT_SAI: 'S', GERAR_BI: 'S' },
			devolucaoVenda: { TIPO: 'D', ENT_SAI: 'E', GERAR_BI: 'N' },
			remessaIndustrializacao: { TIPO: 'O', ENT_SAI: 'S', GERAR_BI: 'N' },
			retornoIndustrializacao: { TIPO: 'O', ENT_SAI: 'E', GERAR_BI: 'N' },
			devolucaoCompra: { TIPO: 'D', ENT_SAI: 'S', GERAR_BI: 'N' },
			compra: { TIPO: 'C', ENT_SAI: 'E', GERAR_BI: 'N' },
		};
		expect(Object.keys(transacoes).filter((k) => entra(transacoes[k]))).toEqual(['venda', 'devolucaoVenda']);
		expect(Object.keys(transacoes).filter((k) => ehDevolucao(transacoes[k]))).toEqual(['devolucaoVenda']);
	});

	test('sinal: venda soma, devolução subtrai; contagens só das vendas', () => {
		expect(dev.SINAL()).toBe("IF((t.TIPO = 'D' AND t.ENT_SAI = 'E'), -1, 1)");
		expect(dev.assinado('mp.QUANTIDADE')).toBe("(IF((t.TIPO = 'D' AND t.ENT_SAI = 'E'), -1, 1) * mp.QUANTIDADE)");
		expect(dev.soVenda('nf.CODIGO')).toBe("IF((t.TIPO = 'D' AND t.ENT_SAI = 'E'), NULL, nf.CODIGO)");
		expect(dev.daDevolucao('mp.QUANTIDADE')).toBe("IF((t.TIPO = 'D' AND t.ENT_SAI = 'E'), mp.QUANTIDADE, 0)");
		expect(dev.ITEM_DO_LADO()).toBe("mp.ENT_SAI = IF((t.TIPO = 'D' AND t.ENT_SAI = 'E'), 'E', 'S')");
	});

	test('base do faturamento dos painéis (Regiões): valor, item e margem com o sinal da devolução', () => {
		expect(baseFat.valor('tudo')).toBe(dev.assinado('nf.TOTAL_NF'));
		expect(baseFat.valor('produtos')).toBe(dev.assinado('(mp.TOTAL - mp.VALOR_DESCONTO)'));
		expect(baseFat.valorBruto('servicos')).toBe('(ms.TOTAL - ms.VALOR_DESCONTO)');
		expect(baseFat.juncao('produtos')).toContain(dev.ITEM_DO_LADO());
		expect(baseFat.margemCampos('produtos')).toContain(dev.assinado('(mp.QUANTIDADE * mp.CUSTO_MEDIO)'));
	});

	test('resumo das devoluções', () => {
		expect(dev.resumoDevolucao({ dev_notas: '2', dev_valor: '2482.4300', dev_quantidade: '8.0000000' })).toEqual({ notas: 2, valor: 2482.43, quantidade: 8 });
		expect(dev.resumoDevolucao({ dev_notas: 0, dev_valor: null })).toEqual({ notas: 0, valor: 0 });
		expect(dev.camposDevolucao({ valor: 'nf.TOTAL_NF' })).not.toContain('dev_quantidade');
	});
});

describe('ranking com o líquido (venda − devolução)', () => {
	test('itens só com devolução ficam fora do ranking e somam no total', () => {
		const { ranking, fora } = dev.separarRanking([
			{ chave: 'A', faturado: '500', quantidade: '5' },
			{ chave: 'B', faturado: '0', quantidade: '0' },
			{ chave: 'C', faturado: '-120.5', quantidade: '-2' },
		]);
		expect(ranking.map((l) => l.chave)).toEqual(['A']);
		expect(fora).toEqual({ itens: 2, faturado: -120.5, quantidade: -2 });
	});
});

describe('Segmentação de grade descontando a devolução', () => {
	beforeEach(() => db.query.mockReset());

	test('variação 7911: 80 vendidas − 8 devolvidas = 72; grade só com devolução fora do ranking', async () => {
		const sqls = [];
		db.query.mockImplementation(async (sql) => {
			sqls.push(semEspacos(sql));
			if (/AS chave, COUNT\(DISTINCT/.test(sql)) {
				return [
					{ chave: 'G112', notas: 40, clientes: 37, variacoes: 1, quantidade: 72, faturado: 22906.75, ultima: '2026-09-23', dev_notas: 1, dev_valor: 2482.43, dev_quantidade: 8 },
					{ chave: 'G7', notas: 0, clientes: 0, variacoes: 0, quantidade: -2, faturado: -500, ultima: null, dev_notas: 1, dev_valor: 500, dev_quantidade: 2 },
				];
			}
			if (/FROM \S+\.grades gr/.test(sql)) return [{ codigo: 112, nome: '3079 CAMISA CHLOE', marca: '', grupo: '', ativo: 'S' }, { codigo: 7, nome: 'Outra', marca: '', grupo: '', ativo: 'S' }];
			if (/AS dev_notas/.test(sql) && !/GROUP BY/.test(sql)) return [{ dev_notas: 2 }];
			if (/GROUP BY mp.PRODUTO/.test(sql)) return [{ produto: 7911, nome: '3079 CAMISA CHLOE - QUAKER / P', quantidade: 72, faturado: 22906.75, devolvido_quantidade: 8, caracteristicas: 'TAMANHO: P' }];
			if (/COUNT\(\*\) AS n FROM/.test(sql)) return [{ n: 33 }];
			return [];
		});
		const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
		await grades.painel({ query: { data_inicial: '2025-12-01', data_final: '2026-11-18', escopo: 'todos', grade: 'G112' }, userId: 1, supervisor: 'S' }, res);
		expect(res.status).not.toHaveBeenCalled();
		const d = res.json.mock.calls[0][0];

		// SQL: transações de venda com Gerar BI e as devoluções de venda; quantidade e valor com o sinal
		const ranking = sqls.find((s) => /AS chave, COUNT\(DISTINCT/.test(s));
		expect(ranking).toContain(semEspacos(dev.TRANSACAO()));
		expect(ranking).toContain("SUM((IF((t.TIPO = 'D' AND t.ENT_SAI = 'E'), -1, 1) * mp.QUANTIDADE)) AS quantidade");
		expect(ranking).toContain("COUNT(DISTINCT IF((t.TIPO = 'D' AND t.ENT_SAI = 'E'), NULL, nf.CODIGO)) AS notas");
		expect(ranking).not.toMatch(/t\.GERAR_BI = 'S' JOIN/);

		expect(d.ranking.map((l) => l.chave)).toEqual(['G112']);
		expect(d.ranking[0]).toMatchObject({ quantidade: 72, faturado: 22906.75, devolvido: 2482.43, devolvido_quantidade: 8, percentual: 100, classe: 'A' });
		expect(d.resumo).toMatchObject({
			faturado: 22406.75, faturado_ranking: 22906.75, quantidade: 70, itens: 1,
			devolucoes: { notas: 2, valor: 2982.43, quantidade: 10 }, fora_ranking: { itens: 1, faturado: -500, quantidade: -2 },
		});
		expect(d.grade.variacoes[0]).toMatchObject({ produto: 7911, quantidade: 72, devolvido_quantidade: 8 });
	});
});
