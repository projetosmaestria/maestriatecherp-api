const PedidoService = require('../../services/vendas/pedidos');
const Mvto_tributo = require('../../models/financeiro/mvto_tributo');
const Faturamento = require("../../models/financeiro/faturamentos");
const helper = require('../../utils/helper.util');
const Prod_notas = require('../../models/vendas/prod_notas');

module.exports.create = async function (req, res) {
    try {
        let impostos = null;

        // Se a requisição for de nota de entrada (possui fornecedor_id ou ent_sai = E), não calcula impostos na API
        const isNotaEntrada = Boolean(req.body.fornecedor_id || req.body.ent_sai === 'E');

        if (!isNotaEntrada && req.body.cliente_id) {
            try {
                impostos = await PedidoService.imposto(req.body);
            } catch (errImposto) {
                console.warn('⚠️ [mvto_tributo] Cálculo de impostos não retornou dados:', errImposto.message);
            }
        }

        const mvto_tributos = [];

        for (let i = 0; i < req.body.produtos.length; i++) {
            let produto = req.body.produtos[i];

            var data = {
                chave_mvto: req.body.chave_mvto,
                prod_serv: 'P',
                ent_sai: req.body.ent_sai || 'E',
                produto_id: produto.produto_id,
                item: produto.sequencia,
                base_ipi: 0,
                valor_ipi: 0,
                base_icms: 0,
                valor_icms: 0,
                valor_difer: 0,
                valor_pis: 0,
                valor_cofins: 0,
                base_pis: 0,
                base_cofins: 0,
                base_iss: 0,
                valor_iss: 0
            };

            if (impostos && impostos.produtos && impostos.produtos[i] !== undefined) {
                let imposto = impostos.produtos[i];

                let data_imposto = {
                    base_ipi: imposto.base_ipi || 0,
                    valor_ipi: imposto.valor_ipi || 0,
                    base_icms: imposto.base_icms || 0,
                    valor_icms: imposto.valor_icms || 0,
                    valor_difer: imposto.valor_difal || 0,
                    valor_pis: imposto.valor_pis || 0,
                    valor_cofins: imposto.valor_cofins || 0,
                    base_pis: imposto.base_pis || 0,
                    base_cofins: imposto.base_cofins || 0,
                    base_iss: 0,
                    valor_iss: 0
                };

                data = { ...data, ...data_imposto };

                // Atualiza cfop do mvto_produtos se retornado pelo cálculo de impostos
                if (imposto.cfop) {
                    const foundItem = await Prod_notas.findOne({ where: { produto_id: produto.produto_id, chave_mvto: req.body.chave_mvto } });
                    if (foundItem) {
                        await foundItem.update({ cfop: imposto.cfop });
                    }
                }
            }

            mvto_tributos.push(await Mvto_tributo.create(data));
        }

        var base_icms_total = 0;
        var valor_icms_total = 0;
        
        for (let i = 0; i < mvto_tributos.length; i++) {
            var prod_trib = mvto_tributos[i].dataValues;
            base_icms_total += parseFloat(prod_trib.base_icms || 0);
            valor_icms_total += parseFloat(prod_trib.valor_icms || 0);
        }

        if (base_icms_total > 0 || valor_icms_total > 0) {
            try {
                const foundItem = await Faturamento.findOne({ where: { codigo: req.body.chave_mvto } });
                if (!foundItem) {
                    throw `Faturamento ${req.body.chave_mvto} não encontrado.`;
                }

                let data = {
                    base_icms: parseFloat(foundItem.dataValues.base_icms || 0) + base_icms_total,
                    valor_icms: parseFloat(foundItem.dataValues.valor_icms || 0) + valor_icms_total
                };

                await foundItem.update(data);
            } catch (erro) {
                throw erro;
            }
        }

        res.json(mvto_tributos);
    } catch (erro) {
        console.error('❌ [mvto_tributo] Erro ao gravar mvto_tributos:', erro);
        res.status(500).send(erro);
    }
};
