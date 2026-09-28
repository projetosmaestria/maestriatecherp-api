const ParametroCampos = require('../../models/parametro/parametro_web_campos');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	try{
        const where = {};
        if (req.query.id_empresa) where.id_empresa = req.query.id_empresa;
        if (req.query.modulo) where.modulo = req.query.modulo;
        if (req.query.campo) where.campo = req.query.campo;
        if (req.query.ativo) where.ativo = req.query.ativo;

        const total = await ParametroCampos.count({ where });
        const data = await ParametroCampos.findAll({ where });
		
		res.json({ total, data });
	}catch(erro){
		console.log(erro);
		res.status(500).send(erro);
	}
}

module.exports.update = async function (req, res) {
    try {
		const foundItem = await ParametroCampos.findOne({ where: { id: req.body.id}})

        if(foundItem){
			foundItem.ativo = req.body.ativo
			foundItem.save()
			res.json(foundItem)
		}else{
			res.status(401).send("Campo não encontrado")
		}
	} catch (erro) {
        res.status(500).send(erro)
	}
}