const CaracGradeService = require('../../services/geral/carac_grade');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	try {
		let params = req.query
		params.token_api = req.token_api

		const caracs_grade = await CaracGradeService.list(params)
		for (let i = 0; i < caracs_grade.length; i++) {
			caracs_grade[i].codigo = helper.verificarCodificarPk(caracs_grade[i].codigo)
		}
		res.json({ "total": caracs_grade.length, "data": caracs_grade })
	} catch (erro) {
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function (req, res) {
	try {
		const carac_grade = await CaracGradeService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api })
		if (carac_grade != null)
			carac_grade.codigo = helper.verificarCodificarPk(carac_grade.codigo)

		res.json(carac_grade)
	} catch (erro) {
		console.log(erro)
		res.status(500).send({ erro })
	}
}

module.exports.create = async function (req, res) {
	try {
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const carac_grade = await CaracGradeService.create(req.body);
		res.json(carac_grade);
	} catch (erro) {
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function (req, res) {
	try {
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let carac_grade = await CaracGradeService.update(pReq)

		carac_grade.codigo = helper.verificarCodificarPk(carac_grade.codigo)

		res.json(carac_grade);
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
		const carac_grade = await CaracGradeService.delete(list_ids);
		res.json(carac_grade);
	} catch (erro) {
		console.log(erro)
		res.status(500).send(erro)
	}
}