const ExpedicaoHistService = require('../../services/vendas/expedicao_hist');

module.exports.index = async function(req, res) {
    try {
        const result = await ExpedicaoHistService.list(req.params);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.create = async function(req, res) {
    try {
        const result = await ExpedicaoHistService.create(req.body);
        res.json({ success: true, data: result });
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};
