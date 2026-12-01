var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var modelo_veic = require("../../controllers/geral/modelo_veic");

/* GET modelo_veic */
router.get('/', verificarjwt, (req, res) => {
    modelo_veic.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    modelo_veic.filtros(req, res);
});

/* GET modelo_veic */
router.get('/:id', verificarjwt, (req, res) => {
    modelo_veic.read(req, res);
});

/* PUT modelo_veic */
router.put('/:id', verificarjwt, (req, res) => {
    modelo_veic.update(req, res);
});

/* POST modelo_veic */
router.post('/', verificarjwt, (req, res) => {
    modelo_veic.create(req, res);
});

/* DELETE modelo_veic */
router.delete('/:id', verificarjwt, async (req, res) => {
    modelo_veic.delete(req, res);
});

module.exports = router;