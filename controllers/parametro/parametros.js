const BloqueioVendas = require('../../models/vendas/bloqueio_vendas')

module.exports.index = async function(req, res) {
    parametros = new Object()
    // parametros.decimal_prod_unit = 2
    // parametros.decimal_prod_qtde = 1
    // parametros.decimal_prod_unit_compras = 2
    // parametros.decimal_prod_qtde_compras = 1
    // parametros.decimal_prod_unit_vendas = 2
    // parametros.decimal_prod_qtde_vendas = 1
    parametros.desconto_maximo = 100
    

    let bloq = await BloqueioVendas.findAll({ limit: 1 })
    if(bloq.length > 0){
        parametros.desconto_maximo = bloq[0].dataValues.desconto_maximo
    }
    res.json(bloq);
}
