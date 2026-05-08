const VinculoProdEnderecamentoService = require('../../services/enderecamento/vinculo_prod_enderecamento');

module.exports.index = async function(req, res) {
    try {
        const result = await VinculoProdEnderecamentoService.list(req.query);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.sync = async function(req, res) {
    try {
        const { enderecamento_id, produtos } = req.body;
        if (!enderecamento_id) {
            return res.status(400).send({ erro: 'ID do endereçamento é obrigatório' });
        }
        const result = await VinculoProdEnderecamentoService.sync(enderecamento_id, produtos);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.deleteByEnderecamento = async function(req, res) {
    try {
        await VinculoProdEnderecamentoService.deleteByEnderecamento(req.params.id);
        res.json({ success: true });
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.getByProductBarcode = async function(req, res) {
    try {
        const result = await VinculoProdEnderecamentoService.listByProductBarcode(req.params.barcode);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};
