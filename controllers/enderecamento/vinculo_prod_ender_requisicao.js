const VinculoProdEnderRequisicaoService = require('../../services/enderecamento/vinculo_prod_ender_requisicao');

module.exports.index = async function(req, res) {
    try {
        const result = await VinculoProdEnderRequisicaoService.list(req.query);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};

module.exports.create = async function(req, res) {
    try {
        const { enderecamento_id, produto_id } = req.body;
        if (!enderecamento_id || !produto_id) {
            return res.status(400).send({ erro: 'ID do endereçamento e do produto são obrigatórios' });
        }
        const result = await VinculoProdEnderRequisicaoService.create({ enderecamento_id, produto_id });
        res.json(result);
    } catch (erro) {
        res.json({ erro: erro.message });
    }
};

module.exports.finish = async function(req, res) {
    try {
        const result = await VinculoProdEnderRequisicaoService.finish(req.params.id);
        res.json(result);
    } catch (erro) {
        res.status(500).send({ erro: erro.message });
    }
};
