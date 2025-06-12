const Prod_notas = require('../../models/vendas/prod_notas');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
    try{
        let params = req.query
        const prod_notas = await Prod_notas.list(params)
        for(let i = 0; i < prod_notas.length; i++){
            prod_notas[i].codigo = helper.verificarCodificarPk(prod_notas[i].codigo)
        }

        var where = []
        if (typeof req.query.cliente !== 'undefined' && req.query.cliente != '') {
            where.push({ cliente: `${req.query.cliente}` });
        }

        res.json({ "total": prod_notas.length, "data": prod_notas })
    }catch(erro){
        res.status(500).send({erro})
    }
}

module.exports.read = async function(req, res) {
    try{
        const prod_notas = await Prod_notas.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
        if(prod_notas != null)
            prod_notas.codigo = helper.verificarCodificarPk(prod_notas.codigo)
        
        res.json(prod_notas)
    }catch(erro){
        res.status(500).send({erro})
    }
}

module.exports.create = async function(req, res) {
    try {
        req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
        const prod_notas = await Prod_notas.create(req.body);
        res.json(prod_notas);
    } catch (erro) {
        res.status(500).send(erro)
    }
}

module.exports.update = async function(req, res) {
    try{
        const pReq = req.body;
        pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

        let prod_notas = await Prod_notas.update(pReq)
        
        prod_notas.codigo = helper.verificarCodificarPk(prod_notas.codigo)
        res.json(prod_notas);
    }catch(erro){
        res.status(500).send(erro)
    }
}

module.exports.delete = async function(req, res) {
    const id = req.params.id;
    var list_ids = [];

    id.split(',').forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });

    try{
        const prod_notas = await Prod_notas.delete(list_ids);
        res.json(prod_notas);
    }catch(erro){
        res.status(500).send(erro)
    }
}