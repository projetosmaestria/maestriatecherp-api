const Op = require('sequelize').Op;
const PedidoService = require('../../services/vendas/pedidos');
const Pedido = require('../../models/vendas/pedido');
const helper = require('../../utils/helper.util');

function PedidoBody(body){
    let pedido = new {
        identificacao_interna: req.body.identificacao_interna,
        codigo_externo: req.body.codigo_externo,
        situacao: req.body.situacao,
        data_cancelamento: req.body.cancelado ? data : null,
        contato: req.body.contato,
        frete: req.body.frete,
        tabela: req.body.tabela,
        destacar: req.body.destacar,
        data_inicio_separacao: req.body.situacao_separacao == 'S' ? data : null,
        tipo_pedido: req.body.tipo_pedido_id,
        status: req.body.status_id,
        filial: req.body.filial_id,
        vendedor: req.body.vendedor_id,
        transportadora: req.body.transportadora_id,
        forma_pagamento: req.body.forma_pagamento_id,
        setor: req.body.setor_id,

        total_servico: req.body.valor_total_servico,
        per_desconto_servico: req.body.valor_descontos_servico,
        total_produtos: req.body.valor_total_produto,
        per_desconto_produto: req.body.valor_descontos_produto,
        valor_frete: req.body.valor_frete,
        outras_despesas: req.body.valor_outra_despesas,
        total_geral: req.body.valor_total_geral,
        peso_bruto: req.body.peso_bruto,
        peso_liquido: req.body.peso_liquido,
        quantidade: req.body.quantidade_volumes,
        pis_dest: req.body.valor_total_pis,
        confins_dest: req.body.valor_total_cofins,
        valor_fcp: req.body.valor_total_fcp,
        valor_icms_rec: req.body.valor_total_icms_recolhido,
        valor_icms_sub: req.body.valor_total_icms_sub,
        base_icms_sub: req.body.valor_base_icms_sub,
        base_fcp: req.body.valor_base_fcp,
        tributos: req.body.tributos,
        data_cadastro: data,
        hora_cadastro: hora,
        previsao_entrega: req.body.data_previsao_entrega,
        data_prazo_faturamento: req.body.data_prazo_faturamento,
        observacoes: req.body.observacoes,
        observacoes2: req.body.observacoes2,
        
        cliente: req.body.cliente.codigo,
        logradouro: req.body.endereco.logradouro,
        numero: req.body.endereco.numero,
        complemento: req.body.endereco.complemento,
        bairro: req.body.endereco.bairro,
        cidade: req.body.endereco.cidade,
        estado: req.body.endereco.estado,
        cep: req.body.endereco.cep,
    }

    return pedido
}

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		const pedidos = await PedidoService.list(params)
		for(let i = 0; i < pedidos.length; i++){
			pedidos[i].codigo = helper.verificarCodificarPk(pedidos[i].codigo)
			pedidos[i].cliente = helper.verificarCodificarPk(pedidos[i].cliente)
			pedidos[i].vendedor = helper.verificarCodificarPk(pedidos[i].vendedor)
		}
		res.json({ "total": pedidos.length, "data": pedidos })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function(req, res) {
	try{
		const pedido = await PedidoService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		pedido.codigo = helper.verificarCodificarPk(pedido.codigo)
		pedido.cliente.codigo = helper.verificarCodificarPk(pedido.cliente.codigo)
		for(let i = 0; i < pedido.produtos.length; i++){
			pedido.produtos[i].codigo = helper.verificarCodificarPk(pedido.produtos[i].codigo)
		}

		res.json(pedido)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		const pedido = await PedidoService.create(req.body);
		pedido.codigo = helper.verificarCodificarPk(pedido.codigo)
		pedido.cliente.codigo = helper.verificarCodificarPk(pedido.cliente.codigo)
		for(let i = 0; i < pedido.produtos.length; i++){
			pedido.produtos[i].codigo = helper.verificarCodificarPk(pedido.produtos[i].codigo)
		}
		res.json(pedido);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
    const id = req.params.id;

	const foundItem = await Pedido.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Pedido ${id} não encontrado.`
		});
	}

    let data = new Date().toISOString().split('T')[0];
    let hora = new Date().toISOString().split('T')[1];
    
    let pedido = PedidoBody(req.body)
    pedido.data_cancelamento = req.body.cancelado ? data : null
    pedido.data_inicio_separacao = req.body.situacao_separacao == 'S' ? data : null

	await foundItem.update(pedido)
		.then(num => {
			if (num) {
				res.send({
					message: `Pedido ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Pedido ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do pedido " + id
			});
		});
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});
	await Pedido.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Pedido(s) ${id} removido(s).`
			});
		} else {
			res.send({
				message: `Pedido(s) ${id} não encontrado(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção do(s) pedido(s) " + id
		});
	});
}