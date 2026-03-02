const Op = require('sequelize').Op;
const RegraCFOP = require('../../models/geral/regra_cfop');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
    console.log('CHEGOU');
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

    let regra_cfop = null;
    if (limit == -1)
        regra_cfop = await RegraCFOP.findAll({ where: where, order: [[campo, ordem]] });
    else
        regra_cfop = await RegraCFOP.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

    const regra_cfop_count = await RegraCFOP.count({ where });
    res.json({ "total": regra_cfop_count, "data": regra_cfop });
}

module.exports.read = async function (req, res) {
    const regra_cfop = await RegraCFOP.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
    res.json(regra_cfop);
}

module.exports.create = async function (req, res) {
    let data_cadastro = new Date();
    req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
    const regra_cfop = await RegraCFOP.create(req.body);
    res.json(regra_cfop);
}

module.exports.update = async function (req, res) {
    const id = req.params.id;

    const foundItem = await RegraCFOP.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
    if (!foundItem) {
        res.send({
            message: `Regra de CFOP ${id} não encontrado.`
        });
    }

    await foundItem.update(req.body)
        .then(num => {
            if (num) {
                res.send({
                    message: `Regra de CFOP ${id} atualizado.`
                });
            } else {
                res.send({
                    message: `Regra de CFOP ${id} n�o foi encontrado ou algum dado n�o p�de ser alterado!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na atualiza��o do Regra de CFOP " + id
            });
        });
}

module.exports.delete = async function (req, res) {
    const id = req.params.id;
    var list_ids = [];

    id.split(',').forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });
    await RegraCFOP.destroy({ where: { codigo: { [Op.in]: list_ids } } })
        .then(num => {
            if (num > 0) {
                res.send({
                    message: `Regra(s) de CFOP(s) ${id} removido(s).`
                });
            } else {
                res.send({
                    message: `Regra(s) de CFOP(s) ${id} não encontrado(s)!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na remo��o do(s) Regra(s) de CFOP(s) " + id
            });
        });
}