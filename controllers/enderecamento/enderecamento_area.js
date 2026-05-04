const EnderecamentoAreaService = require('../../services/enderecamento/enderecamento_area');

module.exports.index = async function(req, res) {
    try {
        const result = await EnderecamentoAreaService.list(req.query);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.show = async function(req, res) {
    try {
        const result = await EnderecamentoAreaService.getById(req.params.id);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.create = async function(req, res) {
    try {
        const result = await EnderecamentoAreaService.create(req.body);
        res.json({ success: true, data: result });
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.update = async function(req, res) {
    try {
        const result = await EnderecamentoAreaService.update(req.params.id, req.body);
        res.json({ success: true, data: result });
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.delete = async function(req, res) {
    try {
        await EnderecamentoAreaService.delete(req.params.id);
        res.json({ success: true });
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};
