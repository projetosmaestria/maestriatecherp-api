const ProdutoService = require('../../services/compras/produto')
const Produto = require('../../models/compra/produto');
const Parametros = require('../../models/parametro/parametros');
const FotoProduto = require('../../models/compra/foto_produto');
const helper = require('../../utils/helper.util');
const formidable = require('formidable');
const fs = require('fs'); 

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		const produtos = await ProdutoService.list(params)
		for(let i = 0; i < produtos.length; i++){
			produtos[i].codigo = helper.verificarCodificarPk(produtos[i].codigo)
			if(produtos[i].tabela != undefined){
				produtos[i].tabela.codigo = helper.verificarCodificarPk(produtos[i].tabela.codigo)
			}
		}
		res.json({ "total": produtos.length, "data": produtos })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function(req, res) {
	try{
		let tabela = null
		if(req.query.tabela != undefined){
			tabela = helper.verificarDecodificarPk(req.body.tabela)
		}

		const produto = await ProdutoService.details({ codigo: helper.verificarDecodificarPk(req.params.id), tabela })
		if(produto != null){
			produto.codigo = helper.verificarCodificarPk(produto.codigo)
			produto.tabela.codigo = helper.verificarCodificarPk(produto.tabela.codigo)
		}
		res.json(produto)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const produto = await ProdutoService.create(req.body);
		res.json(produto);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let produto = await ProdutoService.update(pReq)
		
		produto.codigo = helper.verificarCodificarPk(produto.codigo)
		
		res.json(produto);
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
		const produto = await ProdutoService.delete(list_ids);
		res.json(produto);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.foto_download = async (req, res) => {
	const parametros = await Parametros.findOne();
	const foto = await FotoProduto.findOne({where: { codigo: helper.verificarDecodificarPk(req.params.id) }});
	
	if(foto != null){
		const filePath = parametros.fotos.toString() + foto.foto.toString()
		
		res.writeHead(200, {"Content-Type": "image/jpeg" });
		fs.readFile(filePath, (err, content) => {
			// Serving the image
			res.end(content);
		});
	}
}

module.exports.foto_upload = async (req, res) => {
	const parametros = await Parametros.findOne();
	const produto = await Produto.findOne({where: {codigo: helper.verificarDecodificarPk(req.params.id_produto) }})

	if(produto != null){
		const id_produto = helper.verificarDecodificarPk(produto.codigo)

		//Create an instance of the form object
		const form = new formidable.IncomingForm();

		//Process the file upload in Node
		form.parse(req, function (error, fields, file) {
			const filepath = file.foto.filepath;
			const strct = file.foto.originalFilename.split('.')
			const ext = strct[strct.length-1].toLowerCase()
			const filename = id_produto+'_'+file.foto.newFilename+'.'+ext
			
			const path = parametros.fotos.toString()+filename;
			
			//Copy the uploaded file to a custom folder
			fs.rename(filepath, path, function () {
				//save file info in database
				FotoProduto.create({
					produto: id_produto,
					descricao: filename,
					foto: filename
				})

				//Send a NodeJS file upload confirmation message
				res.json({filename});
			});
		});
	}else{
		res.status(404).json({
			message: "Produto não encontrado"
		});
	}
}