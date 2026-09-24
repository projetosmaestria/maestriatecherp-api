const EmpresaService = require('../../services/parametro/empresa');
const ClienteService = require("../../services/geral/cliente");
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		params.userId = req.userId

		const empresas = await EmpresaService.list(params)
		for(let i = 0; i < empresas.length; i++){
			empresas[i].codigo = helper.verificarCodificarPk(empresas[i].codigo)
		}
		res.json({ "total": typeof empresas.total !== 'undefined' ? empresas.total : empresas.length, "data": empresas })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function (req, res) {
	try{
		const empresa = await EmpresaService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api, userId: req.userId })
		if(empresa != null)
			empresa.codigo = helper.verificarCodificarPk(empresa.codigo)
		
		res.json(empresa)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function (req, res) {
    try {
        const { id_cliente_origem } = req.body;
        
        // Consulta o cliente no banco
        const cliente = await ClienteService.details({ codigo: id_cliente_origem });
        
        if (cliente.id_empresa_dest !== null) {
            return res.status(400).json({ error: "O cliente já está vinculado a uma empresa." });
        }
        
        // Se tudo estiver certo, cria a empresa
        const empresa = await EmpresaService.create(req.body);
        res.json(empresa);
        
    } catch (erro) {
        console.error("Erro ao criar empresa:", erro);
        res.status(500).send({ error: "Erro interno do servidor." });
    }
};

module.exports.update = async function (req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)
		let empresa = await EmpresaService.update(pReq)
		
		empresa.codigo = helper.verificarCodificarPk(empresa.codigo)
		//empresa.vendedor.codigo = helper.verificarCodificarPk(empresa.vendedor.codigo)
		empresa.vendedor_id = helper.verificarCodificarPk(empresa.vendedor_id)
		
		res.json(empresa);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const empresa = await EmpresaService.delete(list_ids);
		res.json(empresa);
	}catch(erro){
		res.status(500).send(erro)
	}
}