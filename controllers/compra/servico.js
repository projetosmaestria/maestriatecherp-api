const ServicoService = require('../../services/compras/servico');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		
		const servicos = await ServicoService.list(params)
		for(let i = 0; i < servicos.length; i++){
			servicos[i].codigo = helper.verificarCodificarPk(servicos[i].codigo)
		}
		res.json({ "total": servicos.length, "data": servicos })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function(req, res) {
	try{
		const servico = await ServicoService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api })
		if(servico != null)
			servico.codigo = helper.verificarCodificarPk(servico.codigo)
			
		res.json(servico)
	}catch(erro){
		console.log(erro)
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const servico = await ServicoService.create(req.body);
		res.json(servico);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let servico = await ServicoService.update(pReq)
		
		servico.codigo = helper.verificarCodificarPk(servico.codigo)
		
		res.json(servico);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	const list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const servico = await ServicoService.delete(list_ids);
		res.json(servico);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}