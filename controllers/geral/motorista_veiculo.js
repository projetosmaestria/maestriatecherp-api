const Op = require('sequelize').Op;
const Motorista_veiculo = require('../../models/geral/motorista_veiculo');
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
    if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
        where.push({ ativo: `${req.query.ativo}` });
    }

    let motorista_veiculo = null;
    if (limit == -1)
        motorista_veiculo = await Motorista_veiculo.findAll({ where: where, order: [[campo, ordem]] });
    else
        motorista_veiculo = await Motorista_veiculo.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

    const motorista_veiculo_count = await Motorista_veiculo.count({ where });
    res.json({ "total": motorista_veiculo_count, "data": motorista_veiculo });
}

module.exports.read = async function (req, res) {
    const motorista_veiculo = await Motorista_veiculo.findOne({ where: { id: helper.verificarDecodificarPk(req.params.id) } });
    res.json(motorista_veiculo);
}

module.exports.create = async function (req, res) {
    const motorista_veiculo = await Motorista_veiculo.create(req.body);
    res.json(motorista_veiculo);
}

module.exports.update = async function (req, res) {
    const id = req.params.id;

    const foundItem = await Motorista_veiculo.findOne({ where: { id: helper.verificarDecodificarPk(id) } });
    if (!foundItem) {
        res.send({
            message: `Veículo vinculado ao motorista ${id} n�o encontrado.`
        });
    }
    await foundItem.update(req.body)
        .then(num => {
            if (num) {
                res.send({
                    message: `Veículo vinculado ao motorista ${id} atualizada.`
                });
            } else {
                res.send({
                    message: `Veículo vinculado ao motorista ${id} n�o foi encontrado ou algum dado n�o p�de ser alterado!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na atualiza��o do veículo vinculado ao motorista " + id
            });
        });
}

module.exports.delete = async function (req, res) {
    const id = req.params.id;
    var list_ids = [];

    id.split(',').forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });

    await Motorista_veiculo.destroy({ where: { id: { [Op.in]: list_ids } } })
        .then(num => {
            if (num > 0) {
                res.send({
                    message: `Veículo(s) vinculado ao motorista ${id} removido(s).`
                });
            } else {
                res.send({
                    message: `Veículo(s) vinculado ao motorista ${id} n�o encontrado(s)!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na remo��o do(s) Veículo(s) vinculado ao motorista " + id
            });
        });
}