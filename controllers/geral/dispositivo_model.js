const Op = require('sequelize').Op;
const Dispositivo_model = require('../../models/geral/dispositivo_model');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
    if (typeof req.query.offset === 'undefined') {
        var offset = 0;
    } else {
        var offset = parseInt(req.query.offset);
    }
    if (typeof req.query.limit === 'undefined') {
        var limit = 100;
    } else {
        var limit = parseInt(req.query.limit);
    }

    var campo = "id";
    var ordem = "desc";
    if (typeof req.query.ordem !== 'undefined') {
        var req_ordem = JSON.parse(req.query.ordem);
        if (typeof req_ordem[0].campo !== 'undefined') {
            campo = req_ordem[0].campo;
        }
        if (typeof req_ordem[0].ordem !== 'undefined') {
            var ordem = req_ordem[0].ordem;
        }
    }

    var where = [];
    if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
        where.push({ [Op.or]: { id: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, descricao: { [Op.like]: `%${req.query.texto}%` } } });
    }
    if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
        if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
            where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
        }
        if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
            where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
        }
    }

    let dispositivo_model = null;
    if (limit == -1)
        dispositivo_model = await Dispositivo_model.findAll({ where: where, order: [[campo, ordem]] });
    else
        dispositivo_model = await Dispositivo_model.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

    const dispositivo_model_count = await Dispositivo_model.count({ where });
    res.json({ "total": dispositivo_model_count, "data": dispositivo_model });
}

module.exports.read = async function (req, res) {
    const dispositivo_model = await Dispositivo_model.findOne({ where: { id: helper.verificarDecodificarPk(req.params.id) } });
    res.json(dispositivo_model);
}

module.exports.create = async function (req, res) {
    let data_cadastro = new Date();
    req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
    const dispositivo_model = await Dispositivo_model.create(req.body);
    res.json(dispositivo_model);
}

module.exports.update = async function (req, res) {
    const id = req.params.id;

    const foundItem = await Dispositivo_model.findOne({ where: { id: helper.verificarDecodificarPk(id) } });
    if (!foundItem) {
        res.send({
            message: `Modelo de Dispositivo ${id} n�o encontrada.`
        });
    }
    await foundItem.update(req.body)
        .then(num => {
            if (num) {
                res.send({
                    message: `Modelo de Dispositivo ${id} atualizada.`
                });
            } else {
                res.send({
                    message: `Modelo de Dispositivo ${id} n�o foi encontrada ou algum dado n�o p�de ser alterada!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na atualiza��o da modelo de dispositivo " + id
            });
        });
}

module.exports.delete = async function (req, res) {
    const id = req.params.id;
    var list_ids = [];

    id.split(',').forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });

    await Dispositivo_model.destroy({ where: { id: { [Op.in]: list_ids } } })
        .then(num => {
            if (num > 0) {
                res.send({
                    message: `Modelo(s) de Dispositivo(s)${id} removido(s).`
                });
            } else {
                res.send({
                    message: `Modelo(s) de Dispositivo(s) ${id} n�o encontrado(s)!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na remo��o da(s) Modelo(s) de Dispositivo(s) " + id
            });
        });
}