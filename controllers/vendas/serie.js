const SerieService = require('../../services/vendas/serie');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		
		const series = await SerieService.list(params)
		for(let i = 0; i < series.length; i++){
			series[i].codigo = helper.verificarCodificarPk(series[i].codigo)
		}
		res.json({ "total": series.length, "data": series })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function(req, res) {
	try{
		const serie = await SerieService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		if(serie != null)
			serie.codigo = helper.verificarCodificarPk(serie.codigo)
			
		res.json(serie)
	}catch(erro){
		console.log(erro)
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const serie = await SerieService.create(req.body);
		res.json(serie);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let serie = await SerieService.update(pReq)
		
		serie.codigo = helper.verificarCodificarPk(serie.codigo)
		
		res.json(serie);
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
		const serie = await SerieService.delete(list_ids);
		res.json(serie);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}