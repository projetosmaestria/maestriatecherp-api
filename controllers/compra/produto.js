const ProdutoService = require('../../services/compras/produto');
const WapstoreService = require('../../services/integracao/wapstore')
const Produto = require('../../models/compra/produto');
const Parametros = require('../../models/parametro/parametros');
const FotoProduto = require('../../models/compra/foto_produto');
const helper = require('../../utils/helper.util');
const formidable = require('formidable');
const { dirname } = require('path');
const fs = require('fs'); 
const Pendencia = require('../../models/integracao/pendencias');

// Atualize o método index no controller para usar a nova função quando houver setor
module.exports.index = async function(req, res) {
    try {
        let params = req.query;
        
        // Decide qual função do service usar
        const produtos = params.setor ? 
            await ProdutoService.listWithStock(params) :
            await ProdutoService.list(params);
        
        // Processa os resultados
        for(let i = 0; i < produtos.length; i++){
            produtos[i].codigo = helper.verificarCodificarPk(produtos[i].codigo);
            if(produtos[i].tabela != undefined){
                produtos[i].tabela.codigo = helper.verificarCodificarPk(produtos[i].tabela.codigo);
            }
        }
        
        res.json({ 
            total: produtos.total, 
            data: produtos 
        });
    } catch(erro) {
        res.status(500).send({erro});
    }
}

module.exports.read = async function(req, res) {
	try{
		let tabela = null
		if(req.query.tabela != undefined){
			tabela = helper.verificarDecodificarPk(req.query.tabela)
		}

		let setor = req.query.setor || req.query.setor_id;
		let empresa = req.query.empresa || req.query.filial;

		const produto = await ProdutoService.details({ 
			codigo: helper.verificarDecodificarPk(req.params.id), 
			tabela,
			setor,
			empresa
		})
		if(produto != null){
			produto.codigo = helper.verificarCodificarPk(produto.codigo)
			if(produto.tabela != undefined && produto.tabela.codigo != undefined){
				produto.tabela.codigo = helper.verificarCodificarPk(produto.tabela.codigo)
			}
		}
		res.json(produto)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		const produto = await ProdutoService.create(req.body);

		if (produto.integrar_wapstore == "S") {
			await CriarPendenciaWapstore(produto);
		}

		res.json(produto);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(req.params.id)

		let produto = await ProdutoService.update(pReq);
		produto.codigo = helper.verificarCodificarPk(produto.codigo);

		if (produto.integrar_wapstore == "S") {
			await CriarPendenciaWapstore(produto);
		}
		
		res.json(produto);
	}catch(erro){
		res.status(500).send(erro)
	}
}

async function CriarPendenciaWapstore(produto) {
	let integracao_wapstore = await WapstoreService.list({ ativo: 'S' });
	for (let i = 0; i < integracao_wapstore.length; i++) {

		if (integracao_wapstore[i].dataValues.integrar_grade == "S" || integracao_wapstore[i].dataValues.integrar_produto == "S") {
			var pendencia = {
				api: 'WAPSTORE',
				prioridade: 5,
				empresa_id: integracao_wapstore[i].dataValues.empresa_id,
				tabela_preco_id: 0
			};

			if (integracao_wapstore[i].dataValues.integrar_grade == "S" && produto.grade != 0) {
				pendencia.objeto = 'GRADE';
				pendencia.id_objeto = produto.grade;
				await Pendencia.create(pendencia);
			} else {
				pendencia.objeto = 'PRODUTO';
				pendencia.id_objeto = produto.codigo;
				await Pendencia.create(pendencia);
			}

		}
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

	// D:/SISTEMAXKEY/IMAGENSPRODUTOS/
	parametros.dataValues.fotos = "/dados/xkey/sax/fotos/"
	
	
	// const fotos = await FotoProduto.findAll({where: { produto: helper.verificarDecodificarPk(req.params.id) }});
	const foto = await FotoProduto.findOne({where: { produto: helper.verificarDecodificarPk(req.params.id), seq: 1 }});
	
	const appDir = dirname(require.main.filename);

	if(foto != null && fs.existsSync(parametros.fotos.toString() + foto.dataValues.descricao)){
		fileToLoad = fs.readFileSync(parametros.fotos.toString() + foto.dataValues.descricao);
	}else{
		fileToLoad = fs.readFileSync(appDir + '/no_image.jpg');
	}
	
	res.writeHead(200, {'Content-Type':  'image/jpeg' });
	res.end(fileToLoad, 'binary');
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

module.exports.read_by_codbarras = async function (req, res) {
	try {
		let tabela = null
		if (req.query.tabela != undefined) {
			tabela = helper.verificarDecodificarPk(req.body.tabela)
		}

		const produto = await ProdutoService.detailsCodbarras({ codigo: helper.verificarDecodificarPk(req.params.id), tabela })
		if (produto != null) {
			produto.codigo = helper.verificarCodificarPk(produto.codigo)
			produto.tabela.codigo = helper.verificarCodificarPk(produto.tabela.codigo)
		}
		res.json(produto)
	} catch (erro) {
		res.status(500).send({ erro })
	}
}