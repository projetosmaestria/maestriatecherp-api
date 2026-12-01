const ClienteContatoService = require('../../services/geral/cliente_contato');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
    try {
        let params = req.query;
        params.user = {
            id: req.userId,
            supervisor: req.supervisor,
            tipo: req.tipo,
            operacoes: req.operacoes,
        };

        const contatos = await ClienteContatoService.list(params);

        for (let i = 0; i < contatos.length; i++) {
            contatos[i].codigo = helper.verificarCodificarPk(contatos[i].codigo);
            contatos[i].cliente_id = helper.verificarCodificarPk(contatos[i].cliente_id);
        }

        res.json({ total: contatos.length, data: contatos });
    } catch (erro) {
        res.status(500).send({ erro: erro.message || erro });
    }
};

module.exports.read = async function (req, res) {
    try {
        const contato = await ClienteContatoService.details({ codigo: req.params.id });
        if (contato != null) {
            contato.codigo = helper.verificarCodificarPk(contato.codigo);
            contato.cliente_id = helper.verificarCodificarPk(contato.cliente_id);
        }
        res.json(contato);
    } catch (erro) {
        res.status(500).send({ erro: erro.message || erro });
    }
};

module.exports.create = async function (req, res) {
    try {
        let salvo = await ClienteContatoService.create(req.body);
        if (salvo != null) {
            salvo.codigo = helper.verificarCodificarPk(salvo.codigo);
            salvo.cliente_id = helper.verificarCodificarPk(salvo.cliente_id);
        }
        res.json(salvo);
    } catch (erro) {
        res.status(500).send({ erro: erro.message || erro });
    }
};

module.exports.update = async function (req, res) {
    try {
        let pReq = req.body;
        pReq.codigo = req.params.id || pReq.codigo;
        let salvo = await ClienteContatoService.update(pReq);
        if (salvo != null) {
            salvo.codigo = helper.verificarCodificarPk(salvo.codigo);
            salvo.cliente_id = helper.verificarCodificarPk(salvo.cliente_id);
        }
        res.json(salvo);
    } catch (erro) {
        res.status(500).send({ erro: erro.message || erro });
    }
};

module.exports.delete = async function (req, res) {
    try {
        const id = req.params.id;
        const list_ids = id.split(',');
        const result = await ClienteContatoService.delete(list_ids);
        res.json({ success: true, count: result });
    } catch (erro) {
        res.status(500).send({ erro: erro.message || erro });
    }
};
