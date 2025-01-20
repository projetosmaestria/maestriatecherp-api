const Status = require('../../models/vendas/status');
const Pedido = require('../../models/vendas/pedido');
const Marca = require('../../models/geral/marca');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let lista_status = await Status.findAll({ where: {situacao:'True',/*visivel_cliente_online:'S'*/}, order: [['ordem', 'asc'], ['codigo', 'asc']]})
        let list_not_null = []
        let list_null = []

        // list_not_null.push({
        //     codigo: 0,
        //     descricao: 'Início',
        //     cor: 255255255,
        //     situacao: 'True',
        //     ordem: 0
        // })
        
        for(let i = 0; i < lista_status.length; i++){
            lista_status[i] = lista_status[i].dataValues
            if(lista_status[i].ordem == null){
                list_null.push(lista_status[i])
            }else{
                list_not_null.push(lista_status[i])
            }
        }

        lista_status = list_not_null.concat(list_null)

		res.json({ "total": lista_status.length, "data": lista_status })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update_os = async function(req, res) {
    try{
        console.log(req.body)
        let pedido = await Pedido.findOne({ where: { codigo: req.body.os }})
        let status = await Status.findOne({ where: { codigo: req.body.status }})
        
        if(pedido != null && status != null){
            pedido = pedido.dataValues
            status = status.dataValues

            pedido.status = status.codigo

            await Pedido.update({ status: status.codigo },{ where: { codigo: pedido.codigo }})

            res.json({'success':true})
        }else{
            res.status(401).send('OS ou status não encontrados!')
        }
    }catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function (req, res) {
	const status = await Status.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
	res.json(status);
}

module.exports.create = async function (req, res) {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const status = await Status.create(req.body);
	res.json(status);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await Status.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `status ${id} n�o encontrada.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `status ${id} atualizada.`
				});
			} else {
				res.send({
					message: `status ${id} n�o foi encontrada ou algum dado n�o p�de ser alterada!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualiza��o da status " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Status.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Status(s) ${id} removida(s).`
				});
			} else {
				res.send({
					message: `Status(s) ${id} n�o encontrada(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remo��o do(s) Status(s) " + id
			});
		});
}