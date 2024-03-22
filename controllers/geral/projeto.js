const ProjetoService = require('../../services/geral/projeto');
const helper = require('../../utils/helper.util');
const http = require('http')
const Hashids = require("hashids/cjs");
const Parametros = require('../../models/parametro/parametros');
const fs = require('fs'); 

module.exports.index = async function(req, res) {
	//try{
		let params = req.query
		const projetos = await ProjetoService.list(params)
		
		res.json({ "total": projetos.total, "data": projetos.data })
	// }catch(erro){
	// 	res.status(500).send({erro})
	// }
}