var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var marca_veic = require("../../controllers/geral/marca_veic");

/* GET marca_veic */
router.get('/', verificarjwt, (req, res) => {
    marca_veic.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    marca_veic.filtros(req, res);
});

/* GET marca_veic */
router.get('/:id', verificarjwt, (req, res) => {
    marca_veic.read(req, res);
});

/* PUT marca_veic */
router.put('/:id', verificarjwt, (req, res) => {
    marca_veic.update(req, res);
});

/* POST marca_veic */
router.post('/', verificarjwt, (req, res) => {
    marca_veic.create(req, res);
});

/* DELETE marca_veic */
router.delete('/:id', verificarjwt, async (req, res) => {
    marca_veic.delete(req, res);
});

module.exports = router;