var express = require('express');
var router = express.Router();
var verificarjwt = require("../middlewares/verificarjwt");

var db_publico = require('../databases/publico');
const Subgrupo = require('../models/subgrupo');
const Grupo = require('../models/grupo');

/* GET subgrupos */
router.get('/', verificarjwt, async (req, res) => {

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

	const subgrupos = await Subgrupo.findAll({ offset: offset, limit: limit });
	res.json(subgrupos);

});

/* GET subgrupo */
router.get('/:id', verificarjwt, async (req, res) => {
	const subgrupo = await Subgrupo.findByPk(req.params.id);
	res.json(subgrupo);
});

/* PUT subgrupo */
router.put('/:id', verificarjwt, async (req, res) => {

	const id = req.params.id;

	await Subgrupo.update(req.body, {
		where: { ID: id }
	})
		.then(num => {
			if (num == 1) {
				res.send({
					message: `Subgrupo ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Subgrupo ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do subgrupo " + id
			});
		});

});

/* POST subgrupo */
router.post('/', verificarjwt, async (req, res) => {

	/*const cod_grupo = req.body.COD_GRUPO;
	const subgrupo_codigo = await Subgrupo.findAll({ where: { COD_GRUPO: cod_grupo }, order: [["CODIGO", "DESC"]], limit: 1 });
	
	if (subgrupo_codigo.length !== 0) {
		var row = JSON.stringify(subgrupo_codigo);
		var json_row = JSON.parse(row);
		if (isNaN(parseFloat(json_row[0].CODIGO))) {
			req.body.CODIGO = 1;
		} else {
			req.body.CODIGO = json_row[0].CODIGO + 1;
		}
	} else {
		res.send({
			message: `Grupo ${cod_grupo} não foi encontrado!`
		});
    }*/
	
	const subgrupo = await Subgrupo.create(req.body)
		.then(function (item) {
			res.json(item);
		})
		.catch(function (err) {
			res.status(400).json({ message: err.message });
		});
	
});

module.exports = router;
