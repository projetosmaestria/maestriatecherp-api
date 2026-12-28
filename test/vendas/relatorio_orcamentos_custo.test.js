/*
 * Custo do relatório de orçamentos (controllers/vendas/pedido_venda_relatorio.js): o item já é gravado com o índice do
 * produto indexado (services/vendas/custo_item_venda.js), então o relatório não pode multiplicar de novo.
 * Rodar: npx jest test/vendas/relatorio_orcamentos_custo
 */
const fs = require('fs');
const path = require('path');
const { custoDoItem } = require('../../services/vendas/custo_item_venda');

const fonte = fs.readFileSync(path.join(__dirname, '../../controllers/vendas/pedido_venda_relatorio.js'), 'utf8');

test('o custo gravado no item já leva o índice do produto indexado', () => {
	const produto = { custo_medio: 10, ult_custo: 12, indexado: true };
	expect(custoDoItem(produto, { indice: 5.4 })).toEqual({ custo_medio: 54, ult_custo: 64.8 });
	expect(custoDoItem({ ...produto, indexado: false }, { indice: 5.4 })).toEqual({ custo_medio: 10, ult_custo: 12 });
});

test('o relatório usa o custo gravado, por orçamento e por item, sem o índice', () => {
	expect(fonte).toContain('SUM(po.CUSTO_MEDIO * po.QUANTIDADE) custo');
	expect(fonte).toMatch(/\bpo\.CUSTO_MEDIO \* po\.QUANTIDADE custo\b/);
	expect(fonte).not.toMatch(/INDEXADO|:indice/);
});
