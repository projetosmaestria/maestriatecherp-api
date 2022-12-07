const Op = require('sequelize').Op;
const Produto = require('../../models/compra/produto');
const Parametros = require('../../models/geral/parametros');
const FotoProduto = require('../../models/compra/foto_produto');
const helper = require('../../utils/helper.util');
const formidable = require('formidable');
const fs = require('fs'); 

module.exports.index = async function(req, res) {
	if (typeof req.query.offset === 'undefined') {
		var offset = 0;
	} else {
		var offset = parseInt(req.query.offset);
	}
	if (typeof req.query.limit === 'undefined') {
		var limit = 100;
	} else {
		var limit = parseInt(req.query.limit);
	}

	var campo = "codigo";
	var ordem = "desc";
	if (typeof req.query.ordem !== 'undefined') {
		var req_ordem = JSON.parse(req.query.ordem);
		if (typeof req_ordem[0].campo !== 'undefined') {
			campo = req_ordem[0].campo;
		}
		if (typeof req_ordem[0].ordem !== 'undefined') {
			var ordem = req_ordem[0].ordem;
		}
	}

	var where = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
		where.push({ [Op.or]: { 
            codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, 
            descricao: { [Op.like]: `%${req.query.texto}%` }, 
            descr_reduz: { [Op.like]: `%${req.query.texto}%` },
        }});
	}
	if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
		if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
		}
		if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
		}
	}
	if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
		if (req.query.ativo == "S")
			req.query.ativo = -1;
		else if (req.query.ativo == "N")
			req.query.ativo = 0;
		where.push({ ativo: `${req.query.ativo}` });
	}

	let produtos = null;
	if (limit == -1)
        produtos = await Produto.findAll({ where: where, order: [[campo, ordem]] });
	else
		produtos = await Produto.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const produtos_count = await Produto.count({ where });
	res.json({ "total": produtos_count, "data": produtos });
}

module.exports.read = async function(req, res) {
	const produto = await Produto.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, include: FotoProduto, subQuery: false });
	res.json(produto);
}

module.exports.create = async function(req, res) {
    let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const produto = await Produto.create(req.body);
	res.json(produto);
}

module.exports.update = async function(req, res) {
    const id = req.params.id;

	const foundItem = await Produto.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Produto ${id} não encontrado.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Produto ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Produto ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do Produto " + id
			});
		});
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];
	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});
	await Produto.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Produto(s) ${id} removido(s).`
			});
		} else {
			res.send({
				message: `Produto(s) ${id} nãoo encontrado(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção do(s) Produto(s) " + id
		});
	});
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
				console.log(FotoProduto.create({
					produto: id_produto,
					descricao: filename,
					foto: filename
				}))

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