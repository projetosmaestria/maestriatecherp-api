const CaracteristicaService = require('../../services/geral/caracteristica');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	try {
		let params = req.query
		params.token_api = req.token_api

		const caracteristicas = await CaracteristicaService.list(params)
		for (let i = 0; i < caracteristicas.length; i++) {
			caracteristicas[i].codigo = helper.verificarCodificarPk(caracteristicas[i].codigo)
		}
		res.json({ "total": caracteristicas.length, "data": caracteristicas })
	} catch (erro) {
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function (req, res) {
	try {
		const caracteristica = await CaracteristicaService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api })
		if (caracteristica != null)
			caracteristica.codigo = helper.verificarCodificarPk(caracteristica.codigo)

		res.json(caracteristica)
	} catch (erro) {
		console.log(erro)
		res.status(500).send({ erro })
	}
}

module.exports.create = async function (req, res) {
	try {
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const caracteristica = await CaracteristicaService.create(req.body);
		res.json(caracteristica);
	} catch (erro) {
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function (req, res) {
	try {
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let caracteristica = await CaracteristicaService.update(pReq)

		caracteristica.codigo = helper.verificarCodificarPk(caracteristica.codigo)

		res.json(caracteristica);
	} catch (erro) {
		res.status(500).send(erro)
	}
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	const list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try {
		const caracteristica = await CaracteristicaService.delete(list_ids);
		res.json(caracteristica);
	} catch (erro) {
		console.log(erro)
		res.status(500).send(erro)
	}
}