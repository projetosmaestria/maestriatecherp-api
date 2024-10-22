const SubregiaoService = require('../../services/geral/subregiao');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	try{
		let params = req.query
		params.user = {
			id: req.userId,
			supervisor: req.supervisor,
			operacoes: req.operacoes,
		}

		res.json(await SubregiaoService.list(params))
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function (req, res) {
	try{
		res.json(await SubregiaoService.details({ codigo: helper.verificarDecodificarPk(req.params.id) }))
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function (req, res) {
	try{
		res.json(await SubregiaoService.create(req.body));
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.update = async function (req, res) {
	// try{
		res.json(await SubregiaoService.update(req.body));
	// }catch(erro){
	// 	res.status(500).send(erro)
	// }
}

module.exports.delete = async function (req, res) {
	try{
		res.json(await SubregiaoService.delete(
            req.params.id.split(',')
        ));
	}catch(erro){
		res.status(500).send(erro)
	}
}