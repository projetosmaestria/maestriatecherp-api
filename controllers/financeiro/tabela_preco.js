const TabelaPrecoService = require('../../services/financeiro/tabela_preco');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	// try{
		let params = req.query
		const result = await TabelaPrecoService.list(params)
		const tabelas = result.data
		for(let i = 0; i < tabelas.length; i++){
			tabelas[i].codigo = helper.verificarCodificarPk(tabelas[i].codigo)
		}
		
		res.json({ "total": result.count, "data": tabelas })
	// }catch(erro){
	// 	res.status(500).send({erro})
	// }
}

module.exports.produto = async (req, res)=>{
    const tabelas = await TabelaPrecoService.produto(helper.verificarDecodificarPk(req.params))
    for(let i = 0; i < tabelas.length; i++){
        tabelas[i].codigo = helper.verificarCodificarPk(tabelas[i].codigo)
    }
    res.json({ "total": tabelas.length, "data": tabelas })
}

module.exports.read = async function(req, res) {
	try{
		const params = {
			codigo: helper.verificarDecodificarPk(req.params.id),
			cliente: req.query.cliente,
			vendedor: req.query.vendedor,
			produto: req.query.produto,
		}

		const tabela = await TabelaPrecoService.details(params)
		if(tabela != null){
			tabela.codigo = helper.verificarCodificarPk(tabela.codigo)
			for(let i = 0; i < tabela.clientes.length; i++){
				tabela.clientes[i].codigo = helper.verificarCodificarPk(tabela.clientes[i].codigo)
				tabela.clientes[i].tabela = helper.verificarCodificarPk(tabela.clientes[i].tabela)
				tabela.clientes[i].cliente = helper.verificarCodificarPk(tabela.clientes[i].cliente)
			}
			for(let i = 0; i < tabela.produtos.length; i++){
				tabela.produtos[i].codigo = helper.verificarCodificarPk(tabela.produtos[i].codigo)
				tabela.produtos[i].tabela = helper.verificarCodificarPk(tabela.produtos[i].tabela)
				tabela.produtos[i].cliente = helper.verificarCodificarPk(tabela.produtos[i].cliente)
			}
		}

		res.json(tabela)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		const tabela = await TabelaPrecoService.create(req.body);
		tabela.codigo = helper.verificarCodificarPk(tabela.codigo)
		
		res.json(tabela);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)
        
        if(pReq.clientes != undefined){
            for(let i = 0; i < pReq.clientes.length; i++){
                pReq.clientes[i].codigo = helper.verificarDecodificarPk(pReq.clientes[i].codigo)
                pReq.clientes[i].tabela = helper.verificarDecodificarPk(pReq.clientes[i].tabela)
                pReq.clientes[i].cliente = helper.verificarDecodificarPk(pReq.clientes[i].cliente)
            }
        }
        if(pReq.produtos != undefined){
            for(let i = 0; i < pReq.produtos.length; i++){
                pReq.produtos[i].codigo = helper.verificarDecodificarPk(pReq.produtos[i].codigo)
                pReq.produtos[i].tabela = helper.verificarDecodificarPk(pReq.produtos[i].tabela)
                pReq.produtos[i].produto = helper.verificarDecodificarPk(pReq.produtos[i].produto)
            }
        }

		let tabela = await TabelaPrecoService.update(pReq)
		
		tabela.codigo = helper.verificarCodificarPk(tabela.codigo)
		
		res.json(tabela);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const tabela = await TabelaPrecoService.delete(list_ids);
		res.json(tabela);
	}catch(erro){
		res.status(500).send(erro)
	}
}