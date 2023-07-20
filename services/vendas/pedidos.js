const Op = require('sequelize').Op;
const Pedido = require('../../models/vendas/pedido');
const PedidoItem = require('../../models/vendas/pedido_item');
const PedidoItemServico = require('../../models/vendas/pedido_item_servico');
const Servico = require('../../models/compra/servico');
const Cliente = require('../../models/geral/cliente')
const Vendedor = require('../../models/vendas/colaborador')
const Empresa = require('../../models/parametro/empresa')
const TabPrecos = require('../../models/financeiro/tabela_preco')
const Setor = require('../../models/compra/setor')
const Produto = require('../../models/compra/produto')
const CentroCusto = require('../../models/financeiro/centro_custo')
const TipoPedido = require('../../models/vendas/tipo_pedido');
const helper = require('../../utils/helper.util');
const Fornecedor = require('../../models/compra/fornecedor');
const Serie = require('../../models/vendas/serie');
const Parcela = require('../../models/vendas/parcela');
const FormaPagamento = require('../../models/financeiro/forma_pagamento');
const TipoReceb = require('../../models/financeiro/tipo_recebimento');
const ProdutoCliente = require('../../models/vendas/produto_cliente');
const FotoLaudo = require('../../models/vendas/foto_laudo');
const Marca = require('../../models/geral/marca');
const Status = require('../../models/vendas/status');


async function pedidoItem(pedido){
	if(pedido.produtos != null){
		
		let item_ids = []
		for(let i = 0; i < pedido.produtos.length; i++){
			pedido.produtos[i].orcamento = pedido.codigo

			let item = await PedidoItem.findOne({
				where: {
					orcamento: pedido.produtos[i].orcamento, 
					sequencia: pedido.produtos[i].sequencia,
				}
			})
			
			if(item == null){
				itemSalvo = await PedidoItem.create(pedido.produtos[i])
			}else{
				itemSalvo = await item.update(pedido.produtos[i])
			}
			item_ids.push(itemSalvo.codigo)
		}

		const itens = await PedidoItem.findAll({where: {orcamento: pedido.codigo }})
		
		for(let i = 0; i < itens.length; i++){
			let achou = false
			for(let x = 0; x < item_ids.length; x++){
				if(!achou && itens[i].codigo == item_ids[x]){
					achou = true
				}
			}

			if(!achou){
				PedidoItem.destroy({ where: {codigo: itens[i].dataValues.codigo }})
			}
		}
	}
}

async function pedidoItemServico(pedido){
	if(pedido.servicos != null){
		
		let item_ids = []
		for(let i = 0; i < pedido.servicos.length; i++){
			pedido.servicos[i].orcamento = pedido.codigo

			let item = await PedidoItemServico.findOne({
				where: {
					orcamento: pedido.servicos[i].orcamento, 
					sequencia: pedido.servicos[i].sequencia,
				}
			})
			if(item == null){
				itemSalvo = await PedidoItemServico.create(pedido.servicos[i])
			}else{
				itemSalvo = await item.update(pedido.servicos[i])
			}
			item_ids.push(itemSalvo.codigo)
		}

		const itens = await PedidoItemServico.findAll({where: {orcamento: pedido.codigo }})
		
		for(let i = 0; i < itens.length; i++){
			let achou = false
			for(let x = 0; x < item_ids.length; x++){
				if(!achou && itens[i].codigo == item_ids[x]){
					achou = true
				}
			}

			if(!achou){
				PedidoItemServico.destroy({ where: {codigo: itens[i].dataValues.codigo }})
			}
		}
	}
}

async function pedidoParcela(pedido){
	if(pedido.parcelas != null){
		
		let max_parcela = 0
		for(let i = 0; i < pedido.parcelas.length; i++){
			pedido.parcelas[i].orcamento = pedido.codigo
			
			let item = await Parcela.findOne({
				where: {
					orcamento: pedido.parcelas[i].orcamento, 
					parcela: pedido.parcelas[i].parcela,
				}
			})
			if(item == null){
				itemSalvo = await Parcela.create(pedido.parcelas[i])
			}else{
				itemSalvo = await item.update(pedido.parcelas[i])
			}
			
			if(max_parcela < itemSalvo.parcela){
				max_parcela = itemSalvo.parcela
			}
		}

		await Parcela.destroy({ where: {orcamento: pedido.codigo, parcela: {[Op.gt]: max_parcela}}})
	}
}

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, id_interna: { [Op.like]: `%${params.texto}%` }, cod_externo: { [Op.like]: `%${params.texto}%` } } });
	}
	
	if (typeof params.cliente !== 'undefined' && params.cliente != '') {
		where.push({ [Op.and]: { cliente: params.cliente }});
	}

    let pedidos = await Pedido.findAll(helper.criaCondicaoLista(params, where));
	
	let lista_pedidos = []
	for(let i = 0; i < pedidos.length; i++){
		let pedido = pedidos[i].dataValues
		pedido.cliente = await Cliente.findOne({ where: { codigo: pedido.cliente_id }})
		lista_pedidos.push(pedido)
	}

	return lista_pedidos
}

module.exports.details = async function(params) {
	let pedido = await Pedido.findOne({ where: { codigo: params.codigo }});
	pedido = pedido.dataValues
	
	pedido.cliente = await Cliente.findOne({ where: { codigo: pedido.cliente_id, ativo: 'S' }})
	pedido.filial = await Empresa.findOne({ where: { codigo: pedido.filial_id, ativo: 'S' }})
	pedido.vendedor = await Vendedor.findOne({ where: { codigo: pedido.vendedor_id, ativo: 'S' }})
	pedido.serie = await Serie.findOne({ where: { codigo: pedido.serie_id }})
	pedido.intermediador_marketplace = await Fornecedor.findOne({ where: { codigo: pedido.intermediador_marketplace_id, ativo: 'S' }})
	pedido.intermediador_pagamento = await Fornecedor.findOne({ where: { codigo: pedido.intermediador_pagamento_id, ativo: 'S' }})
	pedido.transportadora = await Fornecedor.findOne({ where: { codigo: pedido.transportadora_id }})
	pedido.forma_pagamento = await FormaPagamento.findOne({ where: { codigo: pedido.forma_pagamento_id }})
	
	let parcelas = await Parcela.findAll({ where: { orcamento: pedido.codigo }})
	for(let i = 0; i < parcelas.length; i++){
		parcelas[i] = parcelas[i].dataValues
		let tipo_receb = await TipoReceb.findOne({ where: {codigo: parcelas[i].tipo_receb}})
		if(tipo_receb != null){
			parcelas[i].tipo_receb = tipo_receb.dataValues
		}
	}
	pedido.parcelas = parcelas

	let tab = await TabPrecos.findOne({ where: { codigo: pedido.tabela_id, ativo: 'S' }})
	if(tab != null){
		pedido.tabela = tab.dataValues
	}
	
	pedido.setor = await Setor.findOne({ where: { codigo: pedido.setor_id, ativo: 'S' }})
	pedido.centro_custo = await CentroCusto.findOne({ where: { codigo: pedido.centro_custo_id, ativo: 'S' }})
	let tipo = await TipoPedido.findOne({ where: { codigo: pedido.tipo_pedido_id, ativo: 1 }})
	if(tipo != null){
		pedido.tipo_pedido = tipo.dataValues
	}

	let produto_cliente = await ProdutoCliente.findOne({ where: {codigo: pedido.cod_prod_os}})
	if(produto_cliente != null){
		pedido.produto_cliente = produto_cliente.dataValues
		if(pedido.produto_cliente != null){
			pedido.produto_cliente.marca = null
			let marca = await Marca.findOne({ where: {codigo: pedido.produto_cliente.marca_id}})
			if(marca != null){
				pedido.produto_cliente.marca = marca.dataValues
			}
		}
	}
	
	
	const Parametros = require('../../models/parametro/parametros');
	const param = await Parametros.findOne()

	pedido.foto_laudo = await FotoLaudo.findAll({ where: {laudo: pedido.codigo}})
	for(let i = 0; i < pedido.foto_laudo.length; i++){
		pedido.foto_laudo[i] = pedido.foto_laudo[i].dataValues
		pedido.foto_laudo[i].foto = Buffer.from(pedido.foto_laudo[i].foto, 'base64').toString('ascii').replace('\\','')
		//pedido.foto_laudo[i].foto = pedido.foto_laudo[i].foto.replaceAll('/','\\')
	}
	
	pedido.lista_status = await Status.findAll({ where: {situacao:'True',visivel_cliente_online:'S'}, order: [['ordem', 'asc']]})

    const pedidoItens = await PedidoItem.findAll({ where: {orcamento: pedido.codigo}})
    
    if(pedidoItens != null){
        pedido.produtos = []
        for(let i = 0; i < pedidoItens.length; i++){
			let prod = pedidoItens[i].dataValues
			delete prod.orcamento
			prod.produto = await Produto.findOne({ where: { codigo: pedidoItens[i].produto, ativo: 'S' }})
			if(prod.produto){
				pedido.produtos.push(prod)
			}
        }
    }

	const pedidoItemServicos = await PedidoItemServico.findAll({ where: {orcamento: pedido.codigo}})
    
    if(pedidoItemServicos != null){
        pedido.servicos = []
        for(let i = 0; i < pedidoItemServicos.length; i++){
			let serv = pedidoItemServicos[i].dataValues
			
			delete serv.orcamento
			serv.servico = await Servico.findOne({ where: { codigo: pedidoItemServicos[i].servico, ativo: 'S' }})
			
			if(serv.servico){
				pedido.servicos.push(serv)
			}
        }
    }

    const cliente = await Cliente.findOne({ where: {codigo: pedido.cliente}})
    if(cliente != null){
        pedido.cliente = cliente.dataValues
    }

	if(pedido.per_desconto_produto==null){pedido.per_desconto_produto=0}
	if(pedido.per_desconto_servico==null){pedido.per_desconto_servico=0}
    
	return pedido
}

// module.exports.foto = async params=>{
// 	const param = await Parametros.findOne()
// 	url = Buffer.from(param.dataValues.fotos, 'base64').toString('ascii') + params.url

// 	// var remoteFile = spawn(
// 	// 	'smbget', 
// 	// 	['--stdout', pedido.foto_laudo[i].foto], 
// 	// 	{shell: process.platform == 'win32'}
// 	// );
// 	// remoteFile.stdout.on('data', function(chunk) {
// 	// 	//handle chunk of data
// 	// });
// 	// remoteFile.on('exit', function(dados) {
// 	// 	//file loaded completely, continue doing stuff
// 	// 	console.log(remoteFile)
// 	// });

// 	var request = require('request');
// 	request.get(url, function (error, response, body) {
// 		if (!error && response.statusCode == 200) {
// 			console.log(body)
// 			// Continue with your processing here.
// 		}
// 	});
// }

module.exports.create = async function(pedido) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		let hora = datetime[1].split('.')[0];
		
		pedido.data_cadastro = data
		pedido.hora_cadastro = hora

		delete pedido.codigo
		if(pedido.data_cancelamento == undefined){ pedido.data_cancelamento = '0001-01-01' }
		if(pedido.tipo_pedido_id == undefined){ pedido.tipo_pedido_id = 0 }
		if(pedido.lig_id_usuario == undefined){ throw new Error('lig_id_usuario iválido') }
		if(pedido.centro_custo_id == ''){ pedido.centro_custo_id = 0 }
		if(pedido.intermediador_marketplace_id == ''){ pedido.intermediador_marketplace_id = 0 }
		if(pedido.intermediador_pagamento_id == ''){ pedido.intermediador_pagamento_id = 0 }
		if(pedido.transportadora_id == ''){ pedido.transportadora_id = 0 }
		if(pedido.serie_id == undefined){ pedido.serie_id = 0 }
		if(pedido.quantidade == ''){ pedido.quantidade = 0 }
		if(pedido.quantidade_fiscal == ''){ pedido.quantidade_fiscal = 0 }
		if(pedido.valor_frete == ''){ pedido.valor_frete = 0 }
		if(pedido.valor_seguro == ''){ pedido.valor_seguro = 0 }
		if(pedido.total_servico == null){ pedido.total_servico = 0 }
		if(pedido.pis_subtr == null){ pedido.pis_subtr = 0 }
		if(pedido.confins_subtr == null){ pedido.confins_subtr = 0 }

		if(pedido.placa_veiculo != ''){
			pedido.veiculo = 1
		}else{
			pedido.veiculo = 0
		}

		pedido.logradouro = "MARQUES DE SAO VICENTE"
		pedido.bairro = "VARZEA DA BARRA FUNDA"
		pedido.cidade = "SAO PAULO"
		pedido.estado = "SP"
		pedido.cep = '01139-003'

		const pedidoSalvo = await Pedido.create(pedido)
		pedido.codigo = pedidoSalvo.codigo
		
		pedidoItem(pedido)
		pedidoItemServico(pedido)
		pedidoParcela(pedido)

		return await this.details(pedidoSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(pedido) {
	try{
		const foundItem = await Pedido.findOne({ where: { codigo: pedido.codigo } });
		
		if (!foundItem) {
			throw `Pedido não encontrado.`
		}
		
		if(pedido.data_cancelamento == null){ pedido.data_cancelamento = '0001-01-01' }
		if(pedido.tipo_pedido_id == undefined){ pedido.tipo_pedido_id = 0 }
		if(pedido.lig_id_usuario == null){ throw 'lig_id_usuario iválido' }
		if(pedido.centro_custo_id == ''){ pedido.centro_custo_id = 0 }
		if(pedido.intermediador_marketplace_id == ''){ pedido.intermediador_marketplace_id = 0 }
		if(pedido.intermediador_pagamento_id == ''){ pedido.intermediador_pagamento_id = 0 }
		if(pedido.transportadora_id == ''){ pedido.transportadora_id = 0 }
		if(pedido.serie_id == undefined){ pedido.serie_id = 0 }
		if(pedido.quantidade == ''){ pedido.quantidade = 0 }
		if(pedido.quantidade_fiscal == ''){ pedido.quantidade_fiscal = 0 }
		if(pedido.valor_frete == ''){ pedido.valor_frete = 0 }
		if(pedido.valor_seguro == ''){ pedido.valor_seguro = 0 }
		if(pedido.placa_veiculo != ''){
			pedido.veiculo = 1
		}else{
			pedido.veiculo = 0
		}
		
		pedido.logradouro = "MARQUES DE SAO VICENTE"
		pedido.bairro = "VARZEA DA BARRA FUNDA"
		pedido.cidade = "SAO PAULO"
		pedido.estado = "SP"
		pedido.cep = '01139-003'

		return await foundItem.update(pedido)
			.then(async result => {
				pedidoItem(pedido)
				pedidoItemServico(pedido)
				pedidoParcela(pedido)
				
				return await result.dataValues;
			})
			.catch(err => {
				throw err
			});
	}catch(erro){
		throw erro
	}
}

module.exports.delete = async function(ids) {
	try{
		await Pedido.destroy({ where: { codigo: { [Op.in]: ids } }})
			.then(result => {
				return result
			})
			.catch(err => {
				throw err
			})
	}catch(erro){
		throw erro
	}
}

module.exports.produtosCliente = async function(cliente) {
	try{
		return await listaProdutos([cliente])
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.produtosRede = async function(cliente) {
	try{
		const clie = await Cliente.findOne({ where: { codigo: cliente }})
		let id_clientes = []
		const clientes = await Cliente.findAll({ where: { rede_grupo: clie.rede_grupo }})
		for(let i = 0; i < clientes.length; i++){
			id_clientes.push(clientes[i].codigo)
		}

		return await listaProdutos(id_clientes)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.servicosCliente = async function(cliente){
	let id_pedidos = []
	const pedidos = await Pedido.findAll({ 
		where: { cliente },
		order: [['data_cadastro', 'DESC']],
		attributes: ['codigo', 'data_cadastro']
	})
	for(let i = 0; i < pedidos.length; i++){
		id_pedidos.push(pedidos[i].codigo)
	}

	let id_servicos = []
	let itens = await PedidoItemServico.findAll({ 
		where: { orcamento: id_pedidos },
		order: [['orcamento', 'DESC']],
		attributes: ['orcamento', 'servico','quantidade']
	})
	for(let i = 0; i < itens.length; i++){
		if(!id_servicos.includes(itens[i].servico)){
			id_servicos.push(itens[i].servico)
		}
	}

	let servicos = await Servico.findAll({ 
		where: { codigo: id_servicos },
		order: [['codigo', 'DESC']],
		attributes: ['codigo', 'descricao','data_cadastro','ativo']
	})


	let lista = []
	for(let p = 0; p < pedidos.length; p++){
		for(let i = 0; i < itens.length; i++){
			if(pedidos[p].codigo == itens[i].orcamento){
				for(let s = 0; s < servicos.length; s++){
					if(itens[i].servico == servicos[s].codigo){
						if(!InList(servicos[r].codigo, lista)){
							lista.push({
								codigo: servicos[s].codigo,
								descricao: servicos[s].aplicacao,
								pedido: pedidos[p].codigo,
								data: pedidos[p].data_cadastro,
								quantidade: itens[i].quantidade
							})
							break
						}
					}
				}
				break
			}
		}
	}

	return lista
}

function InList(value, list){
	for(let i = 0; i < list.length; i++){
		if(list[i].codigo == value){
			return true
		}
	}

	return false
}

async function listaProdutos(id_clientes){
	let id_pedidos = []
	const pedidos = await Pedido.findAll({ 
		where: { cliente: {[Op.in]: id_clientes }},
		order: [['data_cadastro', 'DESC']],
		attributes: ['codigo', 'data_cadastro', 'vendedor_id']
	})
	for(let i = 0; i < pedidos.length; i++){
		pedidos[i].vendedor = await Vendedor.findOne({
			where: { codigo: pedidos[i].vendedor_id},
			attributes: ['codigo', 'nome']
		})
		id_pedidos.push(pedidos[i].codigo)
	}

	let id_produtos = []
	let itens = await PedidoItem.findAll({ 
		where: { orcamento: id_pedidos },
		order: [['orcamento', 'DESC']],
		attributes: ['orcamento', 'produto', 'quantidade']
	})
	
	for(let i = 0; i < itens.length; i++){
		if(!id_produtos.includes(itens[i].produto)){
			id_produtos.push(itens[i].produto)
		}
	}

	let produtos = await Produto.findAll({ where: 
		{ codigo: id_produtos },
		order: [['codigo', 'DESC']],
		attributes: ['codigo', 'descricao', 'data_cadastro','ativo']
	})


	let lista = []
	for(let p = 0; p < pedidos.length; p++){
		for(let i = 0; i < itens.length; i++){
			if(pedidos[p].codigo == itens[i].orcamento){
				for(let r = 0; r < produtos.length; r++){
					if(itens[i].produto == produtos[r].codigo){
						if(!InList(produtos[r].codigo, lista)){
							lista.push({
								codigo: produtos[r].codigo,
								descricao: produtos[r].descricao,
								pedido: pedidos[p].codigo,
								data: pedidos[p].data_cadastro,
								quantidade: itens[i].quantidade,
								vendedor: pedidos[p].vendedor,
							})
						}
						break
					}
				}
				break
			}
		}
	}

	return lista
}
