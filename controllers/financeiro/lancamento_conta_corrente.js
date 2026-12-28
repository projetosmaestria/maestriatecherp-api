const Op = require('sequelize').Op;
const LancamentoContaCorrente = require('../../models/financeiro/lancamento_conta_corrente');
const Sequelize = require('sequelize');
const painel = require('../../services/vendas/painel_vendedores');

module.exports.saldo = async function (req, res) {
    try {
        const { vendedor, filial, data_inicial, data_final } = req.query;

        // Permissão, vendedor, departamento e empresas do Dashboard de vendedores
        const whereClause = painel.where(await painel.escopo(req, { vendedor, filial }), 'usuario_vendedor_id', 'empresa_id');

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
        if (painel.responder(res, error)) return;
        console.error(error);
        res.status(500).json({ error: error.message });
    }
};
