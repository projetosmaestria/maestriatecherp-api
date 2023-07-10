var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var servico = require("../../controllers/compra/servico");

/* GET servicos */
router.get('/', verificarjwt, (req, res) => {
	servico.index(req, res);
});

/* GET servico */
router.get('/:id', verificarjwt, (req, res) => {
	servico.read(req, res);
});

/* PUT servico */
router.put('/:id', verificarjwt, (req, res) => {
	servico.update(req, res);
});

/* POST servico */
router.post('/', verificarjwt, (req, res) => {
	servico.create(req, res);
});

/* DELETE servico */
router.delete('/:id', verificarjwt, async (req, res) => {
	servico.delete(req, res);
});

module.exports = router;
