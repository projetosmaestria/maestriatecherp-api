
// GET /parametros — desconto_maximo (100 = sem limite global), lido pela tela de vendas do SAX Web e pelo aplicativo.
// O limite de cada item vem de POST /pedidos_venda/precos e é conferido na gravação (/pedidos_venda).
module.exports.index = async function(req, res) {
    const parametros = new Object()
    // parametros.decimal_prod_unit = 2
    // parametros.decimal_prod_qtde = 1
    // parametros.decimal_prod_unit_compras = 2
    // parametros.decimal_prod_qtde_compras = 1
    // parametros.decimal_prod_unit_vendas = 2
    // parametros.decimal_prod_qtde_vendas = 1
    parametros.desconto_maximo = 100
    

    // Desde a etapa 2 do orçamento (decisão 2 de 20/11/2026) o desconto máximo é por item, como o desktop (produto/tabela/
    // unidade ou forma de pagamento): POST /pedidos_venda/precos devolve o de cada item e a gravação confere. O % de
    // bloq_venda.DESC_MAXIMO é um critério do bloqueio de vendas do cliente (etapa 3), não o limite do item: aqui fica
    // 100 (sem limite global) para a tela antiga e o aplicativo não cortarem o desconto por ele.
    parametros.desconto_por_item = true
    res.json(parametros);
}
