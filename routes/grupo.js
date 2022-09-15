var express = require('express');
var router = express.Router();
var verificarjwt = require("../middlewares/verificarjwt");

const Grupo = require('../models/grupo');
const Subgrupo = require('../models/subgrupo');
const Op = require('Sequelize').Op;

/* GET grupos */
router.get('/', verificarjwt, async (req, res) => {
	console.log(req.query)
	if (typeof req.query.offset === 'undefined') {
		var offset = 0;
	} else {
		var offset = parseInt(req.query.offset);
	}
	if (typeof req.query.limit === 'undefined') {
		var limit = 100;
	} else {
		var limit = parseInt(req.query.limit);
	}

	var campo = "codigo";
	var ordem = "desc";
	if (typeof req.query.ordem !== 'undefined') {
		var req_ordem = JSON.parse(req.query.ordem);
		if (typeof req_ordem[0].campo !== 'undefined') {
			campo = req_ordem[0].campo;
		}
		if (typeof req_ordem[0].ordem !== 'undefined') {
			var ordem = req_ordem[0].ordem;
		}
	}

	var where = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${req.query.texto}%` }, nome: { [Op.like]: `%${req.query.texto}%` } } });
	}
	if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
		if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
		}
		if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
		}
	}
	if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
		where.push({ ativo: `${req.query.ativo}` });
	}

	let grupos = null;
	if (limit == -1)
		grupos = await Grupo.findAll({ where: where, order: [[campo, ordem]] });
	else
		grupos = await Grupo.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const grupos_count = await Grupo.count({ where });
	res.json({ "total": grupos_count, "data": grupos });
	
});

/* GET grupo */
router.get('/:id', verificarjwt, async (req, res) => {
	/*var query = "SELECT * FROM cad_pgru WHERE CODIGO = '" + req.params.id + "' LIMIT 1";

	db_publico.query(query, function (error, data) {
		if (error) {
			throw error;
		}
		else {
			res.json(data);
		}
	});*/

	const grupo = await Grupo.findByPk(req.params.id, { include: Subgrupo });
	res.json(grupo);

});

/* PUT grupo */
router.put('/:id', verificarjwt, async (req, res) => {

	/*var query = "UPDATE cad_pgru SET NOME = ? WHERE CODIGO = ?";

	db_publico.query(query, [req.body.nome, req.params.id], function (error, data) {
		if (error) {
			throw error;
		}
		else {
			res.send("Grupo "+req.params.id+" atualizado.");
		}
	});*/

	const id = req.params.id;
	
	await Grupo.update(req.body, {
		where: { codigo: id }, logging: console.log
	})
	.then(num => {
		if (num == 1) {
			res.send({
				message: `Grupo ${id} atualizado.`
			});
		} else {
			res.send({
				message: `Grupo ${id} não foi encontrado ou algum dado não pôde ser alterado!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na atualização do grupo " + id
		});
	});

});

/* POST grupo */
router.post('/', verificarjwt, async (req, res) => {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const grupo = await Grupo.create(req.body);
	res.json(grupo);
});

/* DELETE grupo */
router.delete('/:id', verificarjwt, async (req, res) => {
	const id = req.params.id;
	await Grupo.destroy({ where: { codigo: { [Op.in]: id.split(',') } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Grupo(s) ${id} removido(s).`
			});
		} else {
			res.send({
				message: `Grupo(s) ${id} não encontrado(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção do(s) grupo(s) " + id
		});
	});
});

module.exports = router;
