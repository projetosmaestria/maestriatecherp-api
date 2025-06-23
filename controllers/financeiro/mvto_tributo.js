const PedidoService = require('../../services/vendas/pedidos');
const Mvto_tributo = require('../../models/financeiro/mvto_tributo');
const helper = require('../../utils/helper.util');

module.exports.create = async function (req, res) {
    try {
        const impostos = await PedidoService.imposto(req.body);
        const mvto_tributos = [];

        //console.log(impostos)

        for (let i = 0; i < req.body.produtos.length; i++) {
            //console.log(req.body.produtos[i])

            let produto = req.body.produtos[i];

            var data = {
                chave_mvto: req.body.chave_mvto,
                prod_serv: 'P',
                ent_sai: 'E',
                produto_id: produto.produto_id,
                item: produto.sequencia,
            };

            if (impostos.produtos[i] !== undefined) {

                let imposto = impostos.produtos[i];

                let data_imposto = {
                    base_ipi: imposto.base_ipi,
                    valor_ipi: imposto.valor_ipi,
                    base_icms: imposto.base_icms,
                    valor_icms: imposto.valor_icms,
                    valor_difer: imposto.valor_difal,
                    valor_pis: imposto.valor_pis,
                    valor_cofins: imposto.valor_cofins,
                    base_pis: imposto.base_pis,
                    base_cofins: imposto.base_cofins,
                    base_iss: 0,
                    valor_iss: 0
                };

                data = { ...data, ...data_imposto };
            }

            //console.log(data)
            mvto_tributos.push(await Mvto_tributo.create(data));
        }

        res.json(mvto_tributos);
    } catch (erro) {
        res.status(500).send(erro)
    }
}
