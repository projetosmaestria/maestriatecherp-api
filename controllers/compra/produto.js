const ProdutoService = require('../../services/compras/produto');
const WapstoreService = require('../../services/integracao/wapstore')
const Produto = require('../../models/compra/produto');
const Parametros = require('../../models/parametro/parametros');
const FotoProduto = require('../../models/compra/foto_produto');
const helper = require('../../utils/helper.util');
const formidable = require('formidable');
const path = require('path');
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

function getDiretorioFotos() {
	// =========================================================================
	// OPÇÃO WINDOWS (Descomente uma das linhas abaixo quando rodar no Windows):
	// return "C:/SistemaXkey/IMAGENSPRODUTOS/";
	// return "D:/SISTEMAXKEY/IMAGENSPRODUTOS/";
	// return (process.env.PASTA_SAX ? path.join(process.env.PASTA_SAX, 'IMAGENSPRODUTOS') : "C:/SistemaXkey/IMAGENSPRODUTOS/");
	// =========================================================================

	const appDir = path.dirname(require.main.filename);
	
	const caminhosParaTestar = [
		path.resolve(appDir, '../arquivos/xkey-fotos'), // Retorna para /home/casasmix/arquivos
		'/home/casasmix/arquivos/xkey-fotos', // Caminho absoluto cPanel
		'/arquivos/xkey-fotos', // Absoluto na raiz /
		path.resolve(appDir, '../../arquivos/xkey-fotos') // Dois niveis acima
	];

	for (let caminho of caminhosParaTestar) {
		if (fs.existsSync(caminho)) {
			return caminho;
		}
	}
	
	// Fallback para o default se não encontrar a pasta
	return caminhosParaTestar[0];
}

module.exports.foto_download = async (req, res) => {
	try {
		const foto = await FotoProduto.findOne({where: { produto: helper.verificarDecodificarPk(req.params.id), seq: 1 }});
		const appDir = path.dirname(require.main.filename);
		const diretorioFotos = getDiretorioFotos();

		let fileToLoad = null;

		if (foto != null && foto.dataValues && foto.dataValues.descricao) {
			const caminhoArquivo = path.join(diretorioFotos, foto.dataValues.descricao);
			const caminhoAbsoluto = path.join('/arquivos/xkey-fotos', foto.dataValues.descricao);

			if (fs.existsSync(caminhoArquivo)) {
				fileToLoad = fs.readFileSync(caminhoArquivo);
			} else if (fs.existsSync(caminhoAbsoluto)) {
				fileToLoad = fs.readFileSync(caminhoAbsoluto);
			}
		}

		if (!fileToLoad) {
			fileToLoad = fs.readFileSync(path.join(appDir, 'no_image.jpg'));
		}
		
		res.writeHead(200, {'Content-Type': 'image/jpeg' });
		res.end(fileToLoad, 'binary');
	} catch (erro) {
		console.error("Erro ao realizar download da foto:", erro);
		const appDir = path.dirname(require.main.filename);
		const fileToLoad = fs.readFileSync(path.join(appDir, 'no_image.jpg'));
		res.writeHead(200, {'Content-Type': 'image/jpeg' });
		res.end(fileToLoad, 'binary');
	}
}

module.exports.foto_upload = async (req, res) => {
	try {
		const produto = await Produto.findOne({where: {codigo: helper.verificarDecodificarPk(req.params.id_produto) }});

		if (produto != null) {
			const id_produto = helper.verificarDecodificarPk(produto.codigo);
			const form = new formidable.IncomingForm();

			form.parse(req, function (error, fields, file) {
				if (error) {
					return res.status(500).json({ error: "Erro no processamento do upload." });
				}

				const filepath = file.foto.filepath;
				const strct = file.foto.originalFilename.split('.');
				const ext = strct[strct.length-1].toLowerCase();
				const filename = id_produto+'_'+file.foto.newFilename+'.'+ext;
				
				const diretorioFotos = getDiretorioFotos();
				const pathDestino = path.join(diretorioFotos, filename);
				
				fs.rename(filepath, pathDestino, function (err) {
					if (err) {
						return res.status(500).json({ error: "Erro ao salvar o arquivo de foto." });
					}

					FotoProduto.create({
						produto: id_produto,
						descricao: filename,
						foto: filename
					});

					res.json({filename});
				});
			});
		} else {
			res.status(404).json({
				message: "Produto não encontrado"
			});
		}
	} catch (erro) {
		res.status(500).send(erro);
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