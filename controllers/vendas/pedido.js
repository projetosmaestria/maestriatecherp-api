const PedidoService = require('../../services/vendas/pedidos');
const helper = require('../../utils/helper.util');
const http = require('http')
const Hashids = require("hashids/cjs");
const Parametros = require('../../models/parametro/parametros');
const fs = require('fs');
const PlugzapiService = require("../../services/integracao/plugzapi");
const { send } = require('process');
const bancoEmpresa = require('../../utils/banco_empresa');
const PedidoItem = require('../../models/vendas/pedido_item');
const servicoPrecos = require('../../services/precos');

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
		
		const isSupervisor = (req.supervisor && req.supervisor.toString().trim().toUpperCase() === 'S');
		const pode_editar = isSupervisor || await helper.verificarPermissao('017.03', req.userId);
		res.json({ "total": pedidos.total, "data": pedidos, "pode_editar": pode_editar })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function(req, res) {
	try {
		let params = {
			codigo:  helper.verificarDecodificarPk(req.params.id),
			operacoes: req.operacoes,
			supervisor: req.supervisor,
			userId: req.userId
		}
		let pedido = await PedidoService.details(params)
		
		pedido = CodificaCampos(pedido)

		res.json(pedido)
	} catch (erro) {
		console.error("Erro ao obter detalhes do pedido:", erro);
		res.status(500).send({ erro: erro.message || erro })
	}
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

// Itens novos com produto bloqueado para recálculo de preço (os já gravados no pedido continuam, como o desktop)
async function produtosBloqueadosNovos(produtos, codigo) {
	if (!Array.isArray(produtos) || !produtos.length) return []
	const codigos = produtos.map((p) => Number(helper.verificarDecodificarPk(p && (p.produto ?? p.produto_id))) || 0).filter(Boolean)
	let jaGravados = new Set()
	if (codigo) {
		const itens = await PedidoItem.findAll({ where: { orcamento: codigo }, attributes: ['produto'] })
		jaGravados = new Set(itens.map((i) => Number(i.produto)))
	}
	return servicoPrecos.bloqueio.conferir(codigos.filter((c) => !jaGravados.has(c)))
}

module.exports.create = async function(req, res) {
	try{
		console.log("[API Pedido] Iniciando POST /pedido (create)");
		console.log("[API Pedido] Body recebido:", JSON.stringify(req.body).substring(0, 500) + "...");
		const reqPedido = DecodificaCampos(req.body)
		// Produto bloqueado para recálculo de preço não entra (services/precos/bloqueio.js)
		const bloqueados = await produtosBloqueadosNovos(reqPedido.produtos, 0)
		if (bloqueados.length) return res.status(422).json({ message: bloqueados.join('<br>'), erros: bloqueados })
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
		const bloqueados = await produtosBloqueadosNovos(pReq.produtos, pReq.codigo)
		if (bloqueados.length) return res.status(422).json({ message: bloqueados.join('<br>'), erros: bloqueados })
		let pedido = await PedidoService.update(pReq)
		
		console.log("[API Pedido] Pedido atualizado com sucesso!");
		res.json(pedido);
	} catch (erro) {
		console.error("[API Pedido] Erro ao atualizar pedido:", erro);
		res.status(500).send(erro)
	}
}


// Sem uso: DELETE /pedido passou a usar pedido_venda.excluir (esta apagava só o cabeçalho e deixava órfãos)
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
			host: bancoEmpresa.config('API_HOST'),
			port: bancoEmpresa.config('API_PORT'),
			path: '/sax/imposto?token=' + bancoEmpresa.config('API_TOKEN'),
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
			host: bancoEmpresa.config('API_HOST'),
			port: bancoEmpresa.config('API_PORT'),
			path: '/sax/configuracaoImpressao?token=' + bancoEmpresa.config('API_TOKEN') + '&offset=0&limit=100',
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

		// SAX desktop fora do ar ou sem resposta em 20 s: responde em vez de deixar a tela esperando
		request.setTimeout(20000, () => request.destroy(new Error('sem resposta do SAX em 20 s')));
		request.on('error', function (e) {
			console.log('Problem with request: ' + e.message);
			if (!res.headersSent) res.status(502).json({ erro: true, message: 'O SAX não respondeu ao buscar os modelos de impressão.' });
		});

		// post the data
		request.write(JSON.stringify(req.body));
		request.end();
	} catch (error) {
		if (!res.headersSent) res.status(500).json({ erro: true });
	}
}

module.exports.imprimir = async function (req, res) {    
    try {
        var enviar_documento = "";
        let enviarWhatsapp = req.query.whatsapp === 'true';
        
        if (bancoEmpresa.config('PLUGZAPI_INSTANCIA') != "" && bancoEmpresa.config('PLUGZAPI_TEST') == "" && enviarWhatsapp) {
            let pedido = await PedidoService.details({ codigo: req.params.id })
            if (pedido.cliente != null) {
                enviar_documento = pedido.cliente.telefone.trim();
                enviar_documento = enviar_documento.replace("(", "");
                enviar_documento = enviar_documento.replace(")", "");
                enviar_documento = enviar_documento.replace("-", "");
            }
        }

        let options = {
            host: bancoEmpresa.config('API_HOST'),
            port: bancoEmpresa.config('API_PORT'),
            path: '/sax/imprimirPedido?token=' + bancoEmpresa.config('API_TOKEN') + '&id=' + req.params.id + '&configuracao_impressao_id=' + req.params.config + '&imprimir_totais=True',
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

                    if (enviarWhatsapp && bancoEmpresa.config('PLUGZAPI_INSTANCIA') != "" && 
                        (bancoEmpresa.config('PLUGZAPI_TEST') != "" || enviar_documento != "")) {
                        
                        var pdf = require('html-pdf');
                        var options = { format: 'A4' };
                        pdf.create(data, options).toFile('./print-' + req.params.id +'.pdf', function (err, res) {
                            if (err) return console.log('erro gerar pdf '+err);

                            const fs = require('fs');
                            const fileData = fs.readFileSync(res.filename);
                            const base64String = fileData.toString('base64');
                            const contents = `data:application/pdf;base64,${base64String}`;
                            
                            var phone = "";
                            if (bancoEmpresa.config('PLUGZAPI_TEST') != "") {
                                phone = bancoEmpresa.config('PLUGZAPI_TEST');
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
	const params = {
		...req.body,
		codigo: helper.verificarDecodificarPk(req.body.codigo),
		userId: req.userId,
		supervisor: req.supervisor,
	}
	res.json(
		await PedidoService.enviar_email(params)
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
		
		const isSupervisor = (req.supervisor && req.supervisor.toString().trim().toUpperCase() === 'S');
		const pode_editar = isSupervisor || await helper.verificarPermissao('017.03', req.userId);
		res.json({ "total": pedidos.total, "data": pedidos, "pode_editar": pode_editar })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.dashboard = async function(req, res) {
	try {
		const Pedido = require('../../models/vendas/pedido');
		const PedidoItem = require('../../models/vendas/pedido_item');
		const Op = require('sequelize').Op;
		const Sequelize = require('sequelize');

		const { vendedor, filial, data_inicial, data_final, mes, ano } = req.query;

		let whereClause = {
			situacao: { [Op.notIn]: ['EA', 'CA', 'RE'] }
		};

		if (vendedor && vendedor !== '-1') {
			const arrayVendedores = String(vendedor).split(',').map(v => parseInt(helper.verificarDecodificarPk(v.trim()), 10)).filter(v => !isNaN(v));
			if (arrayVendedores.length === 1) {
				whereClause.vendedor_id = arrayVendedores[0];
			} else if (arrayVendedores.length > 1) {
				whereClause.vendedor_id = { [Op.in]: arrayVendedores };
			}
		} else if (vendedor === '-1') {
			whereClause.vendedor_id = -1;
		}

		if (filial) {
			const arrayFiliais = String(filial).split(',').map(f => parseInt(f.trim(), 10)).filter(f => !isNaN(f));
			if (arrayFiliais.length === 1) {
				whereClause.filial = arrayFiliais[0];
			} else if (arrayFiliais.length > 1) {
				whereClause.filial = { [Op.in]: arrayFiliais };
			}
		}

		let dtGte = data_inicial;
		let dtLt = null;

		if (mes && ano) {
			const m = parseInt(mes, 10);
			const a = parseInt(ano, 10);
			dtGte = `${a}-${String(m).padStart(2, '0')}-01`;
			const nextM = m === 12 ? 1 : m + 1;
			const nextA = m === 12 ? a + 1 : a;
			dtLt = `${nextA}-${String(nextM).padStart(2, '0')}-01`;
		} else if (data_inicial && data_final) {
			dtGte = data_inicial;
			if (data_final.endsWith('-01')) {
				dtLt = data_final;
			} else {
				const dFim = new Date(data_final + 'T00:00:00');
				dFim.setDate(dFim.getDate() + 1);
				const y = dFim.getFullYear();
				const m = String(dFim.getMonth() + 1).padStart(2, '0');
				const d = String(dFim.getDate()).padStart(2, '0');
				dtLt = `${y}-${m}-${d}`;
			}
		} else if (data_inicial) {
			dtGte = data_inicial;
		} else if (data_final) {
			dtLt = data_final;
		}

		if (dtGte && dtLt) {
			whereClause.data_cadastro = {
				[Op.gte]: dtGte,
				[Op.lt]: dtLt
			};
		} else if (dtGte) {
			whereClause.data_cadastro = { [Op.gte]: dtGte };
		} else if (dtLt) {
			whereClause.data_cadastro = { [Op.lt]: dtLt };
		}

		const result = await Pedido.findOne({
			where: whereClause,
			attributes: [
				[Sequelize.fn('COUNT', Sequelize.col('CODIGO')), 'total_pedidos'],
				[Sequelize.fn('SUM', Sequelize.col('TOTAL_GERAL')), 'total_geral'],
				[Sequelize.fn('SUM', Sequelize.col('TOTAL_GERAL')), 'valor_total']
			],
			raw: true
		});

		const total_pedidos = result && result.total_pedidos ? parseInt(result.total_pedidos, 10) : 0;
		const total_geral = result && result.total_geral ? parseFloat(result.total_geral) : 0;

		let produtos_vendidos = 0;
		let positivacao = 0;
		let vendedoresArray = [];

		if (total_pedidos > 0) {
			const pedidos = await Pedido.findAll({
				where: whereClause,
				attributes: ['codigo', 'vendedor_id', 'cliente_id', 'total_geral'],
				raw: true
			});

			const arrayCodigosPedidos = [];
			const pedidoParaVendedor = {};
			const vendedoresMap = {};

			pedidos.forEach(p => {
				if (p.codigo != null) {
					arrayCodigosPedidos.push(p.codigo);
					const vId = p.vendedor_id ? String(p.vendedor_id) : '0';
					pedidoParaVendedor[p.codigo] = vId;

					if (!vendedoresMap[vId]) {
						vendedoresMap[vId] = {
							vendedor_id: p.vendedor_id,
							vendas: 0,
							total_geral: 0,
							clientesSet: new Set(),
							produtos_vendidos: 0,
							produtosSet: new Set()
						};
					}

					vendedoresMap[vId].vendas += 1;
					vendedoresMap[vId].total_geral += parseFloat(p.total_geral || 0);
					if (p.cliente_id) {
						vendedoresMap[vId].clientesSet.add(p.cliente_id);
					}
				}
			});

			if (arrayCodigosPedidos.length > 0) {
				const itens = await PedidoItem.findAll({
					where: {
						orcamento: { [Op.in]: arrayCodigosPedidos }
					},
					attributes: ['orcamento', 'produto'],
					raw: true
				});

				produtos_vendidos = itens.length;
				const produtosGlobalSet = new Set();

				itens.forEach(item => {
					if (item.produto != null) {
						produtosGlobalSet.add(item.produto);
					}

					const vId = pedidoParaVendedor[item.orcamento];
					if (vId && vendedoresMap[vId]) {
						vendedoresMap[vId].produtos_vendidos += 1;
						if (item.produto != null) {
							vendedoresMap[vId].produtosSet.add(item.produto);
						}
					}
				});

				positivacao = produtosGlobalSet.size;
			}

			vendedoresArray = Object.values(vendedoresMap).map(v => ({
				vendedor_id: v.vendedor_id,
				vendas: v.vendas,
				total_geral: v.total_geral,
				clientes: v.clientesSet.size,
				produtos_vendidos: v.produtos_vendidos,
				positivacao: v.produtosSet.size
			}));
		}

		res.json({ 
			total_pedidos: total_pedidos, 
			total_geral: total_geral,
			valor_total: total_geral,
			produtos_vendidos: produtos_vendidos,
			positivacao: positivacao,
			vendedores: vendedoresArray
		});
	} catch (error) {
		console.error("Erro no dashboard de pedidos:", error);
		res.status(500).json({ error: error.message });
	}
}