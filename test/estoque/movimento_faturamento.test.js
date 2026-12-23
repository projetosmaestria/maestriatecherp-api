/*
 * Rotina única de estoque (services/estoque/movimento.js): gravações do Gerenciador de faturamentos que não mexem em
 * quantidade nem em saldo — custo do item, data dos movimentos da nota e impostos do item pelo XML. Sem banco
 * (transação falsa que guarda o que a rotina grava).
 * Rodar: npx jest test/estoque/movimento_faturamento
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/integracoes', () => ({ avisar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => false), verificarDecodificarPk: (v) => v }));

const estoque = require('../../services/estoque/movimento');

function transacao() {
	const gravacoes = [];
	const t = { sequelize: { query: jest.fn(async (sql, o) => { gravacoes.push({ sql, ...o }); return [{ affectedRows: 1 }]; }) } };
	return { t, gravacoes };
}

describe('gravações do faturamento na rotina de estoque', () => {
	test('custo do item: só CUSTO_MEDIO/ULT_CUSTO do item F, na transação', async () => {
		const { t, gravacoes } = transacao();
		await estoque.alterarCustoItemFaturamento({ faturamento: 10, item: 2, custo: 4.5 }, { transaction: t });
		expect(gravacoes).toHaveLength(1);
		expect(gravacoes[0].sql).toMatch(/UPDATE teste_principal\.mvto_produtos SET CUSTO_MEDIO = :v, ULT_CUSTO = :v WHERE CHAVE_MVTO = :id AND ITEM = :item AND TIPO = 'F'/);
		expect(gravacoes[0].replacements).toEqual({ v: 4.5, id: 10, item: 2 });
		expect(gravacoes[0].transaction).toBe(t);
	});

	test('custo do produto na nota de entrada: só os itens F do produto, com o índice', async () => {
		const { t, gravacoes } = transacao();
		await estoque.atualizarCustoProdutoNota({ faturamento: 10, produto: 50, indice: 2 }, { transaction: t });
		expect(gravacoes).toHaveLength(1);
		expect(gravacoes[0].sql).toMatch(/SET MP\.CUSTO_MEDIO = P\.CUSTO_MEDIO \* :indice, MP\.ULT_CUSTO = P\.ULT_CUSTO \* :indice\s+WHERE MP\.CHAVE_MVTO = :nota AND MP\.TIPO = 'F' AND MP\.PRODUTO = :produto/);
		expect(gravacoes[0].sql).not.toMatch(/QUANTIDADE|ESTOQUE/);
		expect(gravacoes[0].replacements).toEqual({ indice: 2, nota: 10, produto: 50 });
		expect(gravacoes[0].transaction).toBe(t);
		await expect(estoque.atualizarCustoProdutoNota({ faturamento: 10, produto: 0 }, { transaction: t })).rejects.toMatchObject({ status: 422 });
	});

	test('data da nota: itens (F e ORIGEM) e saldos, sem quantidade', async () => {
		const { t, gravacoes } = transacao();
		await estoque.alterarDataFaturamento({ faturamento: 10, data: '2026-11-30', hora: '10:00:00' }, { transaction: t });
		expect(gravacoes.map((g) => g.sql)).toEqual([
			expect.stringMatching(/mvto_produtos SET DATA_MVTO = :d, HORA_MVTO = :h WHERE CHAVE_MVTO = :id AND TIPO IN \('F', 'ORIGEM'\)/),
			expect.stringMatching(/mvto_saldos SET DATA_MVTO = :d, HORA_MVTO = :h WHERE CHAVE_MVTO = :id/),
		]);
		expect(gravacoes.every((g) => !/QUANTIDADE|ESTOQUE/.test(g.sql))).toBe(true);
	});

	test('impostos do item: grava só colunas fiscais e devolve as linhas afetadas', async () => {
		const { t, gravacoes } = transacao();
		const r = await estoque.atualizarFiscalItemFaturamento({ faturamento: 10, item: 1, campos: { ALIQ_ICMS: 18, CST: '000' } }, { transaction: t });
		expect(r).toEqual({ affectedRows: 1 });
		expect(gravacoes[0].sql).toMatch(/SET ALIQ_ICMS = :ALIQ_ICMS, CST = :CST\s+WHERE CHAVE_MVTO = :id AND ITEM = :item AND TIPO = 'F'/);
	});

	test('impostos do item: recusa coluna que não é imposto (422) sem gravar', async () => {
		const { t, gravacoes } = transacao();
		await expect(estoque.atualizarFiscalItemFaturamento({ faturamento: 10, item: 1, campos: { QUANTIDADE: 5 } }, { transaction: t }))
			.rejects.toMatchObject({ status: 422 });
		expect(gravacoes).toHaveLength(0);
	});

	test('sem faturamento ou sem transação recusa', async () => {
		const { t } = transacao();
		await expect(estoque.alterarCustoItemFaturamento({ faturamento: 0, item: 1, custo: 1 }, { transaction: t })).rejects.toMatchObject({ status: 422 });
		await expect(estoque.alterarDataFaturamento({ faturamento: 10, data: '2026-11-30' }, {})).rejects.toThrow('transação');
	});
});
