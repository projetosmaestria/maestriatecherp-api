const ExpedicaoSeparacaoService = require('../../services/vendas/expedicao_separacao');

module.exports.addToWaitList = async (req, res) => {
    try {
        const result = await ExpedicaoSeparacaoService.addToWaitList(req.body);
        res.status(201).json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

module.exports.getWaitList = async (req, res) => {
    try {
        const result = await ExpedicaoSeparacaoService.getWaitList(req.query);
        res.status(200).json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

module.exports.releaseSeparation = async (req, res) => {
    try {
        const result = await ExpedicaoSeparacaoService.releaseSeparation(req.body);
        res.status(200).json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};
