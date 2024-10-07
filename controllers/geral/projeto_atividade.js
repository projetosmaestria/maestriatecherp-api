const AtividadeService = require('../../services/geral/projeto_atividade');
const helper = require('../../utils/helper.util');
const http = require('http')
const Hashids = require("hashids/cjs");
const Parametros = require('../../models/parametro/parametros');
const fs = require('fs'); 

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		const atividades = await AtividadeService.list(params)
		
		res.json({ "total": atividades.total, "data": atividades.data })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function (req, res) {
	try{
		res.json(
			await AtividadeService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		);
	}catch(erro){
		res.status(500).send({erro})
	}
}
