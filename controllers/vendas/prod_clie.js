const ProdClieService = require('../../services/vendas/prod_clie');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
    try{
        let params = req.query
        const prod_clie = await ProdClieService.list(params)
        for(let i = 0; i < prod_clie.length; i++){
            prod_clie[i].codigo = helper.verificarCodificarPk(prod_clie[i].codigo)
        }

        var where = []
        if (typeof req.query.cliente !== 'undefined' && req.query.cliente != '') {
            where.push({ cliente: `${req.query.cliente}` });
        }

        res.json({ "total": prod_clie.length, "data": prod_clie })
    }catch(erro){
        res.status(500).send({erro})
    }
}

module.exports.read = async function(req, res) {
    try{
        const prod_clie = await ProdClieService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
        if(prod_clie != null)
            prod_clie.codigo = helper.verificarCodificarPk(prod_clie.codigo)
        
        res.json(prod_clie)
    }catch(erro){
        res.status(500).send({erro})
    }
}

module.exports.create = async function(req, res) {
    try {
        req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
        const prod_clie = await ProdClieService.create(req.body);
        res.json(prod_clie);
    } catch (erro) {
        res.status(500).send(erro)
    }
}

module.exports.update = async function(req, res) {
    try{
        const pReq = req.body;
        pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

        let prod_clie = await ProdClieService.update(pReq)
        
        prod_clie.codigo = helper.verificarCodificarPk(prod_clie.codigo)
        res.json(prod_clie);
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
        const prod_clie = await ProdClieService.delete(list_ids);
        res.json(prod_clie);
    }catch(erro){
        res.status(500).send(erro)
    }
}