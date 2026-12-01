/*
 * Cálculo comum de faturamento, custo e lucro dos itens de produto vendidos, usado pelos relatórios que precisam dar o
 * mesmo número: Vendas > Relatórios gerenciais > Vendas, custos e lucros (vendas_custos_lucros.js, relatório 321 do
 * desktop) e CRM e BI > Lucratividade de pedidos (lucratividade_vendas.js). Mude aqui, e não em cada relatório.
 *
 * Todas as expressões usam o item com o apelido "mp" (mvto_produtos, ou a tabela derivada com as mesmas colunas) e a
 * nota com "nf" (cad_nf). Devolução de venda com o sinal trocado: devolucoes_bi.assinado(expr).
 *
 *   LIQUIDO_ITEM      valor do item menos o desconto (o frete não entra)
 *   FRETE_ITEM        frete do item ou, sem ele, o frete da nota rateado pelo valor dos produtos
 *   custoUnitario(c)  custo gravado no item na hora da venda: 'medio' (padrão) ou 'ultimo'
 *   custoItem(c)      quantidade × custo unitário
 *   lucroItem(c)      LIQUIDO_ITEM − custoItem(c)
 */

const LIQUIDO_ITEM = '(mp.TOTAL - mp.VALOR_DESCONTO)';
const FRETE_ITEM = 'IF(mp.FRETE <> 0, mp.FRETE, IF(nf.TOTAL_PRODUTOS > 0, nf.VALOR_FRETE * mp.TOTAL / nf.TOTAL_PRODUTOS, 0))';

const custoUnitario = (custo = 'medio') => (custo === 'ultimo' ? 'mp.ULT_CUSTO' : 'mp.CUSTO_MEDIO');
const custoItem = (custo = 'medio') => `(mp.QUANTIDADE * ${custoUnitario(custo)})`;
const lucroItem = (custo = 'medio') => `(${LIQUIDO_ITEM} - ${custoItem(custo)})`;

module.exports = { LIQUIDO_ITEM, FRETE_ITEM, custoUnitario, custoItem, lucroItem };
