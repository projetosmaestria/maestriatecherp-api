const TipoOSService = require('../../services/vendas/tipo_os');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
    try{
        let params = req.query
        const tipo_os = await TipoOSService.list(params)
        for(let i = 0; i < tipo_os.length; i++){
            tipo_os[i].codigo = helper.verificarCodificarPk(tipo_os[i].codigo)
        }
        res.json({ "total": tipo_os.length, "data": tipo_os })
    }catch(erro){
        res.status(500).send({erro})
    }
}

module.exports.read = async function(req, res) {
    try{
        const tipo_os = await TipoOSService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
        if(tipo_os != null)
            tipo_os.codigo = helper.verificarCodificarPk(tipo_os.codigo)
        
        res.json(tipo_os)
    }catch(erro){
        res.status(500).send({erro})
    }
}

module.exports.create = async function(req, res) {
    try{
        const tipo_os = await TipoOSService.create(req.body);
        tipo_os.codigo = helper.verificarCodificarPk(tipo_os.codigo)
        res.json(tipo);
    }catch(erro){
        res.status(500).send(erro)
    }
}

module.exports.update = async function(req, res) {
    try{
        const pReq = req.body;
        pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

        let tipo_os = await TipoOSService.update(pReq)
        
        tipo_os.codigo = helper.verificarCodificarPk(tipo_os.codigo)
        res.json(tipo_os);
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
        const tipo_os = await TipoOSService.delete(list_ids);
        res.json(tipo_os);
    }catch(erro){
        res.status(500).send(erro)
    }
}