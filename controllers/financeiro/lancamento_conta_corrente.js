const Op = require('sequelize').Op;
const LancamentoContaCorrente = require('../../models/financeiro/lancamento_conta_corrente');
const Sequelize = require('sequelize');

module.exports.saldo = async function (req, res) {
    try {
        const { vendedor, filial, data_inicial, data_final } = req.query;

        let whereClause = {};

        if (vendedor && vendedor !== '-1') {
            const arrayVendedores = vendedor.split(',').map(v => parseInt(v.trim())).filter(v => !isNaN(v));
            if (arrayVendedores.length > 0) {
                whereClause.usuario_vendedor_id = { [Op.in]: arrayVendedores };
            }
        }

        if (filial) {
            const arrayFiliais = filial.split(',').map(f => parseInt(f.trim())).filter(f => !isNaN(f));
            if (arrayFiliais.length > 0) {
                whereClause.empresa_id = { [Op.in]: arrayFiliais };
            }
        }

        if (data_inicial && data_final) {
            whereClause.data_faturamento = {
                [Op.between]: [data_inicial, data_final]
            };
        } else if (data_inicial) {
            whereClause.data_faturamento = { [Op.gte]: data_inicial };
        } else if (data_final) {
            whereClause.data_faturamento = { [Op.lte]: data_final };
        }

        const saldosPorVendedor = await LancamentoContaCorrente.findAll({
            where: whereClause,
            attributes: [
                ['USUARIO_VENDEDOR_ID', 'usuario_vendedor_id'],
                [
                    Sequelize.fn('SUM', Sequelize.literal("CASE WHEN TIPO_MOVIMENTO = 'CREDITO' THEN VALOR WHEN TIPO_MOVIMENTO = 'DEBITO' THEN -VALOR ELSE 0 END")),
                    'saldo'
                ]
            ],
            group: ['USUARIO_VENDEDOR_ID'],
            raw: true
        });

        const saldoResult = await LancamentoContaCorrente.findAll({
            where: whereClause,
            attributes: [
                [
                    Sequelize.fn('SUM', Sequelize.literal("CASE WHEN TIPO_MOVIMENTO = 'CREDITO' THEN VALOR WHEN TIPO_MOVIMENTO = 'DEBITO' THEN -VALOR ELSE 0 END")),
                    'saldo_total'
                ]
            ],
            raw: true
        });

        const saldoTotal = saldoResult.length > 0 && saldoResult[0].saldo_total ? parseFloat(saldoResult[0].saldo_total) : 0;

        res.json({ 
            saldo: saldoTotal,
            vendedores: saldosPorVendedor
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
    }
};
