const BloqueioVendas = require('../../models/vendas/bloqueio_vendas')

// GET /parametros — desconto máximo por item (bloq_venda.DESC_MAXIMO do desktop; 100 = sem limite), lido pela tela de
// vendas do SAX Web e pelo aplicativo. A gravação (/pedidos_venda) confere o mesmo limite.
module.exports.index = async function(req, res) {
    const parametros = new Object()
    // parametros.decimal_prod_unit = 2
    // parametros.decimal_prod_qtde = 1
    // parametros.decimal_prod_unit_compras = 2
    // parametros.decimal_prod_qtde_compras = 1
    // parametros.decimal_prod_unit_vendas = 2
    // parametros.decimal_prod_qtde_vendas = 1
    parametros.desconto_maximo = 100
    

    let bloq = await BloqueioVendas.findAll({ limit: 1 })
    if(bloq.length > 0){
        parametros.desconto_maximo = Number(bloq[0].dataValues.desconto_maximo) || 0
    }
    if (!(Number(parametros.desconto_maximo) > 0)) parametros.desconto_maximo = 100
    res.json(parametros);
}
