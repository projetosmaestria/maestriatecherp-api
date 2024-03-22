const GradeService = require('../../services/geral/grade');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	try {
		let params = req.query
		const grades = await GradeService.list(params)
		res.json({ "total": grades.total, "data": grades })
	} catch (erro) {
		res.status(500).send({ erro })
	}
}

module.exports.read = async function (req, res) {
	try {
		const grade = await GradeService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		if (grade != null)
			grade.codigo = helper.verificarCodificarPk(grade.codigo)

		res.json(grade)
	} catch (erro) {
		console.log(erro)
		res.status(500).send({ erro })
	}
}

module.exports.create = async function (req, res) {
	// try {
		const grade = await GradeService.create(req.body);
		res.json(grade);
	// } catch (erro) {
	// 	console.log(erro)
	// 	res.status(500).send(erro)
	// }
}

module.exports.update = async function (req, res) {
	// try {
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(req.params.id)

		let grade = await GradeService.update(pReq)

		grade.codigo = helper.verificarCodificarPk(grade.codigo)

		res.json(grade);
	// } catch (erro) {
	// 	res.status(500).send(erro)
	// }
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