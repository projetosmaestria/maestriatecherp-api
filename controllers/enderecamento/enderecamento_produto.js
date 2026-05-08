const EnderecamentoProdutoService = require('../../services/enderecamento/enderecamento_produto');

module.exports.index = async function(req, res) {
    try {
        const result = await EnderecamentoProdutoService.list(req.query);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.show = async function(req, res) {
    try {
        const result = await EnderecamentoProdutoService.getById(req.params.id);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.create = async function(req, res) {
    try {
        const result = await EnderecamentoProdutoService.create(req.body);
        res.json({ success: true, data: result });
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.update = async function(req, res) {
    try {
        const result = await EnderecamentoProdutoService.update(req.params.id, req.body);
        res.json({ success: true, data: result });
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.delete = async function(req, res) {
    try {
        await EnderecamentoProdutoService.delete(req.params.id);
        res.json({ success: true });
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.getByProductBarcode = async function(req, res) {
    try {
        const result = await EnderecamentoProdutoService.listByProductBarcode(req.params.barcode);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};
