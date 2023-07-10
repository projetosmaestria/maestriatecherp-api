const Op = require('sequelize').Op;
const TabelaPreco = require('../../models/compra/tabela_preco');
const helper = require('../../utils/helper.util');
const TabelaPrecoCliente = require('../../models/compra/tabela_precos_clientes')
const Cliente = require('../../models/geral/cliente')

module.exports.read = async function(req, res) {
	const cliente = await Cliente.findOne({
		where: {
			codigo: helper.verificarDecodificarPk(req.params.id)
		}
	})
	const tab_cliente = await TabelaPrecoCliente.findAll({
		where: {
			cliente: helper.verificarDecodificarPk(cliente.codigo)
		},
		include: TabelaPreco
	})

	const obj = {
		codigo: cliente.codigo,
		tipo: cliente.tipo,
		nome: cliente.nome,
		doc: cliente.doc,
		ativo: cliente.ativo,
		endereco: cliente.endereco,
		numero: cliente.numero,
		complemento: cliente.complemento,
		bairro: cliente.bairro,
		cep: cliente.cep,
		cidade: cliente.cidade,
		estado: cliente.estado,
		pais: cliente.pais,
		telefone: cliente.telefone,
		observacoes: cliente.observacoes,
		obs_bancaria: cliente.obs_bancaria,
		obs_comercial1: cliente.obs_comercial1,
		obs_comercial2: cliente.obs_comercial2,
		obs_comercial3: cliente.obs_comercial3,
		obs_pessoal: cliente.obs_pessoal,
		data_cadastro: cliente.data_cadastro,
		tabela_precos: []
	}

	for(let i = 0; i < tab_cliente.length; i++){
		obj.tabela_precos.push(tab_cliente[i].tab_preco)
	}

	res.json(obj)
}

module.exports.create = async function(req, res) {
	const tabela = await TabelaPrecoCliente.create({
        cliente: helper.verificarDecodificarPk(req.body.cliente),
        cod_tabela: helper.verificarDecodificarPk(req.body.cod_tabela),
        padrao: req.body.padrao,
    });
	res.json(tabela);
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];
	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await TabelaPrecoCliente.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Tabela de preços(s) ${id} removida(s).`
			});
		} else {
			res.send({
				message: `Tabela de preços(s) ${id} nãoo encontrada(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção da(s) tabela de preços(s) " + id
		});
	});
}
