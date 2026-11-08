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
const Cadastro = require('./produto_cadastro');
const bancoEmpresa = require('../../utils/banco_empresa');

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
        console.error("[API PRODUTOS INDEX ERROR] Erro detalhado:", erro);
        res.status(500).send({
            erro: erro.message || erro,
            stack: erro.stack,
            detalhes: erro
        });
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

		let rawId = req.params.id ? String(req.params.id).trim() : '';
		if (rawId.length > 1 && /[^a-zA-Z0-9\s]$/.test(rawId)) {
			rawId = rawId.slice(0, -1).trim();
		}

		const produto = await ProdutoService.details({ 
			codigo: helper.verificarDecodificarPk(rawId), 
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
	if (!bancoEmpresa.config('CAMINHO_FOTOS')) {
		console.log(">>> AVISO: A variável CAMINHO_FOTOS não está definida no arquivo .env");
		return '';
	}
	
	const appDir = path.dirname(require.main.filename);
	// O path.resolve funciona para os dois casos:
	// Se tiver no .env um caminho absoluto (ex: /arquivos/...) ele usa exatamente o caminho absoluto.
	// Se tiver no .env um caminho relativo (ex: ../../../arquivos/...) ele calcula certinho saindo da pasta da API.
	return path.resolve(appDir, bancoEmpresa.config('CAMINHO_FOTOS'));
}

module.exports.foto_download = async (req, res) => {
	try {
		const foto = await FotoProduto.findOne({where: { produto: helper.verificarDecodificarPk(req.params.id), seq: 1 }});
		const appDir = path.dirname(require.main.filename);
		const diretorioFotos = getDiretorioFotos();

		let fileToLoad = null;

		// Foto gravada no banco (padrão do SAX desktop e da tela de cadastro)
		const tipo = foto && foto.dataValues && Cadastro.tipoImagem(foto.dataValues.foto);
		if (tipo) {
			res.writeHead(200, { 'Content-Type': tipo });
			return res.end(foto.dataValues.foto);
		}

		// Foto gravada como arquivo na pasta de fotos (GRAVAR_FOTO = 'C'): CAMINHO_FOTOS ou parametros.FOTOS acessível
		const conteudo = foto && foto.dataValues ? require('./produto_fotos').conteudoFoto(foto.dataValues.foto) : null;
		const naPasta = conteudo && conteudo.tipo === 'arquivo' ? await require('./produto_fotos').lerArquivo(conteudo.nome) : null;
		if (naPasta) {
			res.writeHead(200, { 'Content-Type': naPasta.mime });
			return res.end(naPasta.buffer);
		}

		if (foto != null && foto.dataValues && foto.dataValues.foto) {
			const fotoNome = Buffer.isBuffer(foto.dataValues.foto) ? foto.dataValues.foto.toString('utf8') : foto.dataValues.foto;
			console.log(">>> Foto encontrada no DB, nome:", fotoNome);
			
			const caminhoArquivo = path.join(diretorioFotos, fotoNome);
			console.log("Tentando ler arquivo em:", caminhoArquivo);

			if (fs.existsSync(caminhoArquivo)) {
				console.log(">>> Arquivo fisico lido no diretorioFotos:", caminhoArquivo);
				fileToLoad = fs.readFileSync(caminhoArquivo);
			} else {
				console.log(">>> ERRO: Arquivo nao existe no caminho fornecido pelo .env");
			}
		} else {
			console.log(">>> ERRO: Foto nao retornou do banco de dados (findOne resultou vazio ou coluna foto em branco).");
		}

		if (!fileToLoad) {
			console.log(">>> Carregando no_image.jpg como fallback.");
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

// Upload antigo: grava no banco com as mesmas regras (permissão, tipo e tamanho) da tela de cadastro
module.exports.foto_upload = async (req, res) => {
	req.params.id = req.params.id_produto;
	return Cadastro.fotoEnviar(req, res);
}

module.exports.upload_fotos = async (req, res) => {
	try {
		console.log("=== INICIANDO UPLOAD DE FOTO (upload_fotos) ===");
		const form = new formidable.IncomingForm();

		form.parse(req, function (error, fields, files) {
			if (error) {
				console.log(">>> ERRO: Falha ao fazer o parse do FormData:", error);
				return res.status(500).json({ error: "Erro no processamento do upload." });
			}
			
			console.log(">>> FormData parseado com sucesso. Lendo arquivos...");

			// Pega o arquivo enviado independentemente do nome do campo (file, foto, arquivo, etc)
			const file = files.file || files.foto || files.arquivo || Object.values(files)[0];
			
			if (!file) {
				console.log(">>> ERRO: Nenhum arquivo foi detectado dentro da requisição.");
				return res.status(400).json({ error: "Nenhum arquivo enviado no FormData." });
			}

			const filepath = file.filepath;
			// Só o nome do arquivo (sem pastas), para não gravar fora do diretório de fotos
			const filename = path.basename(String(file.originalFilename || '')).replace(/[^\w.\- ]/g, '_');
			if (!filename || !/\.(jpe?g|png|gif|webp)$/i.test(filename)) {
				return res.status(422).json({ error: "Envie uma imagem JPG, PNG, GIF ou WebP." });
			}
			
			console.log(">>> Arquivo recebido com sucesso. Nome original:", filename);
			console.log(">>> Salvo temporariamente pelo Node em:", filepath);
			
			const diretorioFotos = getDiretorioFotos();
			const pathDestino = path.join(diretorioFotos, filename);
			
			console.log(">>> Diretório destino recuperado do .env:", diretorioFotos);
			console.log(">>> Copiando arquivo físico para o caminho final:", pathDestino);
			
			fs.copyFile(filepath, pathDestino, function (err) {
				if (err) {
					console.log(">>> ERRO CRÍTICO ao mover arquivo da pasta temporária para o destino final:", err);
					return res.status(500).json({ error: "Erro ao salvar o arquivo no diretório." });
				}
				
				fs.unlink(filepath, (err) => {
					if (err) console.log(">>> Aviso: Não conseguiu apagar arquivo temp:", filepath);
				});

				console.log(">>> SUCESSO! O Arquivo foi gravado em:", pathDestino);
				console.log("=== UPLOAD CONCLUÍDO COM ÊXITO ===");
				res.json({ message: "Upload concluído", filename: filename, caminho: pathDestino });
			});
		});
	} catch (erro) {
		console.error(">>> ERRO FATAL na função upload_fotos:", erro);
		res.status(500).send(erro);
	}
}

module.exports.read_by_codbarras = async function (req, res) {
	try {
		let tabela = null
		if (req.query.tabela != undefined && req.query.tabela !== '') {
			tabela = helper.verificarDecodificarPk(req.query.tabela)
		}

		// O código lido é o código de barras (não um código interno codificado)
		const produto = await ProdutoService.detailsCodbarras({ codigo: String(req.params.id || '').trim(), tabela })
		if (produto != null) {
			produto.codigo = helper.verificarCodificarPk(produto.codigo)
			if (produto.tabela && produto.tabela.codigo !== undefined) produto.tabela.codigo = helper.verificarCodificarPk(produto.tabela.codigo)
		}
		if (produto == null) return res.status(404).json({ message: 'Nenhum produto com este código de barras.' })
		res.json(produto)
	} catch (erro) {
		console.error('Produto por código de barras:', erro)
		res.status(500).json({ message: 'Erro ao buscar o produto pelo código de barras.' })
	}
}