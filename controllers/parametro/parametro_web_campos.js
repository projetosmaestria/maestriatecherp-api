const ParametroCampos = require('../../models/parametro/parametro_web_campos');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	try{
        const total = await ParametroCampos.count()
        const data = await ParametroCampos.findAll()
		
		res.json({ total, data })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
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