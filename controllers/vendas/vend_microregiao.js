const MicrorregiaoService = require('../../services/vendas/vend_microrregiao');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		params.usuario = {
			id: req.userId,
			supervisor: req.supervisor
		}
		
		const microrregioes = await MicrorregiaoService.list(params)
		for(let i = 0; i < microrregioes.length; i++){
			microrregioes[i].codigo = helper.verificarCodificarPk(microrregioes[i].codigo)
		}
		res.json(microrregioes)
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function(req, res) {
	try{
		const microrregiao = await MicrorregiaoService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		if(microrregiao != null)
			microrregiao.codigo = helper.verificarCodificarPk(microrregiao.codigo)
			
		res.json(microrregiao)
	}catch(erro){
		console.log(erro)
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const microrregiao = await MicrorregiaoService.create(req.body);
		res.json(microrregiao);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	// try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let microrregiao = await MicrorregiaoService.update(pReq)
		
		microrregiao.codigo = helper.verificarCodificarPk(microrregiao.codigo)
		
		res.json(microrregiao);
	// }catch(erro){
	// 	res.status(500).send(erro)
	// }
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	const list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const microrregiao = await MicrorregiaoService.delete(list_ids);
		res.json(microrregiao);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}