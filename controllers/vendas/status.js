const Status = require('../../models/vendas/status');
const Pedido = require('../../models/vendas/pedido');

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