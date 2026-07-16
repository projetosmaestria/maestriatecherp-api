const PedidoService = require('../../services/vendas/pedidos');
const helper = require('../../utils/helper.util');
const http = require('http')
const Hashids = require("hashids/cjs");
const Parametros = require('../../models/parametro/parametros');
const fs = require('fs');
const PlugzapiService = require("../../services/integracao/plugzapi");
const { send } = require('process');

function CodificaCampos(pedido){
	if(!['', undefined, null].includes(pedido.codigo)) pedido.codigo = helper.verificarCodificarPk(pedido.codigo)
	if(!['', undefined, null].includes(pedido.cliente_id)) pedido.cliente_id = helper.verificarCodificarPk(pedido.cliente_id)
	if(!['', undefined, null].includes(pedido.cliente)) pedido.cliente.codigo = helper.verificarCodificarPk(pedido.cliente.codigo)
	if(!['', undefined, null].includes(pedido.tabela_id)) pedido.tabela_id = helper.verificarCodificarPk(pedido.tabela_id)
	if(!['', undefined, null].includes(pedido.tabela)) pedido.tabela.codigo = helper.verificarCodificarPk(pedido.tabela.codigo)
	if(!['', undefined, null].includes(pedido.filial_id)) pedido.filial_id = helper.verificarCodificarPk(pedido.filial_id)
	if(!['', undefined, null].includes(pedido.filial)) pedido.filial.codigo = helper.verificarCodificarPk(pedido.filial.codigo)
	if(!['', undefined, null].includes(pedido.vendedor_id)) pedido.vendedor_id = helper.verificarCodificarPk(pedido.vendedor_id)
	if(!['', undefined, null].includes(pedido.vendedor)) pedido.vendedor.codigo = helper.verificarCodificarPk(pedido.vendedor.codigo)
	if(!['', undefined, null].includes(pedido.forma_pagamento)) pedido.forma_pagamento = helper.verificarCodificarPk(pedido.forma_pagamento)
	if(!['', undefined, null].includes(pedido.setor_id)) pedido.setor_id = helper.verificarCodificarPk(pedido.setor_id)
	if(!['', undefined, null].includes(pedido.setor)) pedido.setor.codigo = helper.verificarCodificarPk(pedido.setor.codigo)

	if(!['', undefined, null].includes(pedido.centro_custo_id)) pedido.centro_custo_id = helper.verificarCodificarPk(pedido.centro_custo_id)
	//pedido.centro_custo.codigo = helper.verificarCodificarPk(pedido.centro_custo.codigo)
	if(!['', undefined, null].includes(pedido.tipo_pedido_id)) pedido.tipo_pedido_id = helper.verificarCodificarPk(pedido.tipo_pedido_id)
	//pedido.tipo_pedido.codigo = helper.verificarCodificarPk(pedido.tipo_pedido.codigo)
	
	if(pedido.produtos != undefined){
		for(let i = 0; i < pedido.produtos.length; i++){
			pedido.produtos[i].codigo = helper.verificarCodificarPk(pedido.produtos[i].codigo)
		}
	}

	return pedido
}

function DecodificaCampos(pedido){
	if(!['', undefined, null].includes(pedido.codigo)) pedido.codigo = helper.verificarDecodificarPk(pedido.codigo)
	if(!['', undefined, null].includes(pedido.cliente_id)) pedido.cliente_id = helper.verificarDecodificarPk(pedido.cliente_id)
	if(!['', undefined, null].includes(pedido.tabela_id)) pedido.tabela_id = helper.verificarDecodificarPk(pedido.tabela_id)
	if(!['', undefined, null].includes(pedido.filial_id)) pedido.filial_id = helper.verificarDecodificarPk(pedido.filial_id)
	if(!['', undefined, null].includes(pedido.vendedor_id)) pedido.vendedor_id = helper.verificarDecodificarPk(pedido.vendedor_id)
	if(!['', undefined, null].includes(pedido.forma_pagamento_id)) pedido.forma_pagamento_id = helper.verificarDecodificarPk(pedido.forma_pagamento_id)
	if(!['', undefined, null].includes(pedido.setor_id)) pedido.setor_id = helper.verificarDecodificarPk(pedido.setor_id)
	if(!['', undefined, null].includes(pedido.centro_custo_id)) pedido.centro_custo_id = helper.verificarDecodificarPk(pedido.centro_custo_id)
	if(!['', undefined, null].includes(pedido.tipo_pedido_id)) pedido.tipo_pedido_id = helper.verificarDecodificarPk(pedido.tipo_pedido_id)

	if(pedido.produtos != undefined){
		for(let i = 0; i < pedido.produtos.length; i++){
			pedido.produtos[i].produto = helper.verificarDecodificarPk(pedido.produtos[i].produto)
		}
	}

	return pedido
}

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.user = {
			id: req.userId,
			supervisor: req.supervisor,
			operacoes: req.operacoes,
		}

		const pedidos = await PedidoService.list(params)
		for(let i = 0; i < pedidos.length; i++){
			pedidos[i].codigo = helper.verificarCodificarPk(pedidos[i].codigo)
			pedidos[i].cliente_id = helper.verificarCodificarPk(pedidos[i].cliente_id)
			pedidos[i].cliente.codigo = helper.verificarCodificarPk(pedidos[i].cliente.codigo)
			pedidos[i].vendedor = helper.verificarCodificarPk(pedidos[i].vendedor)
		}
		
		const pode_editar = await helper.verificarPermissao('017.03', req.userId);
		res.json({ "total": pedidos.total, "data": pedidos, "pode_editar": pode_editar })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function(req, res) {
	// try{
		let params = {
			codigo:  helper.verificarDecodificarPk(req.params.id),
			operacoes: req.operacoes,
			supervisor: req.supervisor,
			userId: req.userId
		}
		let pedido = await PedidoService.details(params)
		
		pedido = CodificaCampos(pedido)

		res.json(pedido)
	// }catch(erro){
	// 	res.status(500).send({erro})
	// }
}

module.exports.foto = async function(req, res) {
	const param = await Parametros.findOne()
	url = Buffer.from(param.dataValues.fotos, 'base64').toString('ascii') + req.params.url
	//url = url.replaceAll('/','\\')
	url = url.replace('//','/')

	let strct = url.split('/')
	strct[1] = 'mnt'
	url = strct.join('/')

	if(fs.existsSync(url)){
		fileToLoad = fs.readFileSync(url)
		res.writeHead(200, {'Content-Type':  'image/jpeg' });
		res.end(fileToLoad, 'binary');
	}else{
		res.status(404).send('Image not found')
	}
}

module.exports.create = async function(req, res) {
	try{
		console.log("[API Pedido] Iniciando POST /pedido (create)");
		console.log("[API Pedido] Body recebido:", JSON.stringify(req.body).substring(0, 500) + "...");
		const reqPedido = DecodificaCampos(req.body)
		const pedido = await PedidoService.create(reqPedido);
		console.log("[API Pedido] Pedido criado com sucesso!");
		res.json(CodificaCampos(pedido));
	}catch(erro){
		console.error("[API Pedido] Erro ao criar pedido:", erro);
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try {
		console.log("[API Pedido] Iniciando PUT /pedido (update)");
		console.log("[API Pedido] Body recebido:", JSON.stringify(req.body).substring(0, 500) + "...");
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)
		let pedido = await PedidoService.update(pReq)
		
		console.log("[API Pedido] Pedido atualizado com sucesso!");
		res.json(pedido);
	} catch (erro) {
		console.error("[API Pedido] Erro ao atualizar pedido:", erro);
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
		const pedido = await PedidoService.delete(list_ids);
		res.json(pedido);
	}catch(erro){
		res.status(500).send(erro)
	}
}

/*module.exports.imposto = async function(req, res) {
	try{
		// let options = {
		// 	host: '168.205.190.10',
		// 	port: '8081',
		// 	path: '/sax/imposto',
		// 	method: 'POST',
		// 	headers: {
		// 		'Accept': 'application/json',
		// 		'Content-Type': 'application/json',
		// 		'Access-Control-Allow-Origin': '*',
		// 		'Access-Control-Allow-Headers': "Origin, X-Request-Width, Content-Type, Accept",
		// 		'token': "gEXnkNZ8PeF1V6xZkbaQZDLKz.kSEze1WkcvJitimNhDuJ4uadu"
		// 	}
		// };
		
		let options = {
			host: process.env.API_HOST,
			port: process.env.API_PORT,
			path: '/sax/imposto?token=' + process.env.API_TOKEN,
			method: 'POST',
			headers: {
				'Accept': 'application/json',
				'Content-Type': 'application/json',
				'Access-Control-Allow-Origin': '*',
				'Access-Control-Allow-Headers': "Origin, X-Request-Width, Content-Type, Accept",
			}
		};
	
		// Set up the request
		let request = http.request(options, response=>{
			response.setEncoding('utf8');

			let data = ''
			response.on('data', (chunk) => {
				data += chunk;
			});

			response.on('close', () => {
				try {
					console.log(data)
					res.json(JSON.parse(data!=''?data.replaceAll("\\","/"):'') );
				} catch (erro) {
					console.log(erro)
					res.json('')
				}
			});
		});

		request.on('error', function (e) {
			console.log('IMPOSTO: ' + e.message);
		});
	
		// post the data
		request.write(JSON.stringify(req.body));
		request.end();
	}catch(error){
		res.json( JSON.parse({erro: true}) );
	}
} */

 module.exports.imposto = async function (req, res) {
	try {
		let imposto = await PedidoService.imposto(req.body);

		res.json(imposto);
	} catch (erro) {
		res.status(500).send(erro)
	}
 } 

module.exports.produtosCliente = async function(req, res) {
	try{
		let produtos = await PedidoService.produtosCliente(helper.verificarDecodificarPk(req.query.cliente))
		res.json({ "total": produtos.length, "data": produtos })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.servicosCliente = async function(req, res) {
	try{
		let servicos = await PedidoService.servicosCliente(helper.verificarDecodificarPk(req.query.cliente))
		res.json({ "total": servicos.length, "data": servicos })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.produtosRede = async function(req, res) {
	try{
		let produtos = await PedidoService.produtosRede(helper.verificarDecodificarPk(req.query.cliente))
		res.json({ "total": produtos.length, "data": produtos })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.view = async function(req, res) {
	try{
		// var hashids = new Hashids(process.env.SECRET, 30);
		// //console.log(hashids.encode(req.params.id.replace(' ','')))
		// var codigo_decoded = hashids.decode(req.params.id.replace(' ',''))[0];

		let pedido = await PedidoService.details({ token: req.params.id })
		if(pedido != null){
			pedido = CodificaCampos(pedido)
		}

		if(pedido != null){
			let data_cadastro = new Date(pedido.data_cadastro + ' ' + pedido.hora_cadastro)
			let data_cadastro_90 = data_cadastro.getTime() + 7776000
			
			if(pedido.situacao == 'FI'){
				pedido.expirado = "Ordem já finalizada!"
			}else if(data_cadastro.getTime() >= data_cadastro_90){
				pedido.expirado = "Acesso expirado! Favor entrar em contato com a equipe da Chavenco! - (fone)"
			}
		}

		res.json(pedido)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.nota = async function(req, res) {
	try{
		var hashids = new Hashids(process.env.SECRET, 30);
		//console.log(hashids.encode(req.params.id.replace(' ','')))
		var codigo_decoded = hashids.decode(req.params.id.replace(' ',''))[0];
		
		// if(codigo_decoded == undefined){
		// 	codigo_decoded = helper.verificarDecodificarPk(req.params.id)
		// }
	
		let pedido = await PedidoService.nota({ codigo: codigo_decoded })
		pedido = CodificaCampos(pedido)
		res.json(pedido)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.find = async (req, res) => {
	let result = await PedidoService.find({id: req.body.id, doc: req.body.doc})
	res.json(result)
}

module.exports.configuracao_impressao = async function (req, res) {
	
	try {
		let options = {
			host: process.env.API_HOST,
			port: process.env.API_PORT,
			path: '/sax/configuracaoImpressao?token=' + process.env.API_TOKEN + '&offset=0&limit=100',
			method: 'GET',
			headers: {
				'Accept': 'application/json',
				'Content-Type': 'application/json',
				'Access-Control-Allow-Origin': '*',
				'Access-Control-Allow-Headers': "Origin, X-Request-Width, Content-Type, Accept",
			}
		};
		
		// Set up the request
		let request = http.request(options, response => {
			response.setEncoding('utf8');

			let data = ''
			response.on('data', (chunk) => {
				data += chunk;
			});

			response.on('close', () => {
				try {
					res.json(JSON.parse(data != '' ? data.replace("\\", "/") : ''));
				} catch (erro) {
					console.log(erro)
					res.json('')
				}
			});
		});

		request.on('error', function (e) {
			console.log('Problem with request: ' + e.message);
		});

		// post the data
		request.write(JSON.stringify(req.body));
		request.end();
	} catch (error) {
		res.json(JSON.parse({ erro: true }));
	}
}

module.exports.imprimir = async function (req, res) {    
    try {
        var enviar_documento = "";
        let enviarWhatsapp = req.query.whatsapp === 'true';
        
        if (process.env.PLUGZAPI_INSTANCIA != "" && process.env.PLUGZAPI_TEST == "" && enviarWhatsapp) {
            let pedido = await PedidoService.details({ codigo: req.params.id })
            if (pedido.cliente != null) {
                enviar_documento = pedido.cliente.telefone.trim();
                enviar_documento = enviar_documento.replace("(", "");
                enviar_documento = enviar_documento.replace(")", "");
                enviar_documento = enviar_documento.replace("-", "");
            }
        }

        let options = {
            host: process.env.API_HOST,
            port: process.env.API_PORT,
            path: '/sax/imprimirPedido?token=' + process.env.API_TOKEN + '&id=' + req.params.id + '&configuracao_impressao_id=' + req.params.config + '&imprimir_totais=True',
            method: 'GET'
        };

        let request = http.request(options, response => {
            response.setEncoding('utf8');

            let data = '';
            response.on('data', function (chunk) {
                data += chunk;
            });

            response.on('close', () => {
                try {
                    res.json(data);

                    if (enviarWhatsapp && process.env.PLUGZAPI_INSTANCIA != "" && 
                        (process.env.PLUGZAPI_TEST != "" || enviar_documento != "")) {
                        
                        var pdf = require('html-pdf');
                        var options = { format: 'A4' };
                        pdf.create(data, options).toFile('./print-' + req.params.id +'.pdf', function (err, res) {
                            if (err) return console.log('erro gerar pdf '+err);

                            const fs = require('fs');
                            const fileData = fs.readFileSync(res.filename);
                            const base64String = fileData.toString('base64');
                            const contents = `data:application/pdf;base64,${base64String}`;
                            
                            var phone = "";
                            if (process.env.PLUGZAPI_TEST != "") {
                                phone = process.env.PLUGZAPI_TEST;
                            } else {
                                phone = "55" + enviar_documento;
                            }
                            
                            const sendDocument = PlugzapiService.sendDocument({
                                "phone": phone,
                                "document": contents,
                                "fileName": "Impressão nº " + req.params.id
                            });

                            fs.unlink(res.filename, (err) => {
                                if (err) throw err;
                            });
                        });
                    }

                } catch (erro) {
                    console.log(erro);
                    res.json('');
                }
            });
        });

        request.on('error', function (e) {
            console.log('Problem with request: ' + e.message);
        });

        request.write(JSON.stringify(req.body));
        request.end();

    } catch (error) {
        console.log(error.message);
        res.json({ erro: true });
    }
}

module.exports.enviar_email = async function (req, res) {
	res.json(
		await PedidoService.enviar_email(req.body)
	)
}

module.exports.controlePedidos = async function(req, res) {
	try{
		let params = req.query
		params.user = {
			id: req.userId,
			supervisor: req.supervisor,
			operacoes: req.operacoes,
		}

		const pedidos = await PedidoService.controlePedidos(params)
		for(let i = 0; i < pedidos.length; i++){
			pedidos[i].codigo = helper.verificarCodificarPk(pedidos[i].codigo)
			pedidos[i].cliente_id = helper.verificarCodificarPk(pedidos[i].cliente_id)
			pedidos[i].cliente.codigo = helper.verificarCodificarPk(pedidos[i].cliente.codigo)
			pedidos[i].vendedor = helper.verificarCodificarPk(pedidos[i].vendedor)
		}
		
		const pode_editar = await helper.verificarPermissao('017.03', req.userId);
		res.json({ "total": pedidos.total, "data": pedidos, "pode_editar": pode_editar })
	}catch(erro){
		res.status(500).send({erro})
	}
}