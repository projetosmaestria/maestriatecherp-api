const EmpresaService = require('../../services/parametro/empresa');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		
		const empresas = await EmpresaService.list(params)
		for(let i = 0; i < empresas.length; i++){
			empresas[i].codigo = helper.verificarCodificarPk(empresas[i].codigo)
			if(empresas[i].tabela != undefined){
				empresas[i].tabela.codigo = helper.verificarCodificarPk(empresas[i].tabela.codigo)
			}
		}
		res.json({ "total": empresas.length, "data": empresas })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function (req, res) {
	try{
		const empresa = await EmpresaService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api })
		empresa.codigo = helper.verificarCodificarPk(empresa.codigo)
		
		res.json(empresa)
	}catch(erro){
		res.status(500).send({erro})
	}
}