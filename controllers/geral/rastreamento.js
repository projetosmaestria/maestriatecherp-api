const Op = require('sequelize').Op;
const Rastreamento = require('../../models/geral/rastreamento');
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

    var campo = "codigo";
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
        let txt = req.query.texto
        if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
            where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
        }else{
            where = helper.buscaTexto(txt, ['nome'])
        }
    }
    if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
        if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
            where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
        }
        if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
            where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
        }
    }

    let rastreamentos = null;
    if (limit == -1)
        rastreamentos = await Rastreamento.findAll({ where: where, order: [[campo, ordem]] });
    else
        rastreamentos = await Rastreamento.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

    const rastreamentos_count = await Rastreamento.count({ where });
    res.json({ "total": rastreamentos_count, "data": rastreamentos });
}

module.exports.read = async function (req, res) {
    const rastreamento = await Rastreamento.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
    res.json(rastreamento);
}

module.exports.create = async function (req, res) {
    let data_cadastro = new Date();
    req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
    const rastreamento = await Rastreamento.create(req.body);
    res.json(rastreamento);
}

module.exports.update = async function (req, res) {
    const id = req.params.id;

    const foundItem = await Rastreamento.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
    if (!foundItem) {
        res.send({
            message: `Rastreamento ${id} não encontrado.`
        });
    }

    await foundItem.update(req.body)
        .then(num => {
            if (num) {
                res.send({
                    message: `Rastreamento ${id} atualizado.`
                });
            } else {
                res.send({
                    message: `Rastreamento ${id} n�o foi encontrado ou algum dado n�o p�de ser alterado!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na atualiza��o do Rastreamento " + id
            });
        });
}

module.exports.delete = async function (req, res) {
    const id = req.params.id;
    var list_ids = [];

    id.split(',').forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });
    await Rastreamento.destroy({ where: { codigo: { [Op.in]: list_ids } } })
        .then(num => {
            if (num > 0) {
                res.send({
                    message: `Rastreamento(s) ${id} removido(s).`
                });
            } else {
                res.send({
                    message: `Rastreamento(s) ${id} não encontrado(s)!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na remo��o do(s) Rastreamento(s) " + id
            });
        });
}