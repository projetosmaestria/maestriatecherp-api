var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var resp_lote = require("../../controllers/auxiliares/resp_lote");

/* GET resp_lote */
router.get('/', verificarjwt, (req, res) => {
    resp_lote.index(req, res);
});

/* GET resp_lote */
router.get('/:id', verificarjwt, (req, res) => {
    resp_lote.read(req, res);
});

/* GET resp_lote específico por lote */
router.get('/find/:lote', verificarjwt, (req, res) => {
    resp_lote.findByLote(req, res);
});

router.get('/responsavel/:responsavel', verificarjwt, (req, res) => {
    resp_lote.findByResponsavel(req, res);
});

/* PUT resp_lote */
router.put('/:id', verificarjwt, (req, res) => {
    resp_lote.update(req, res);
});

/* POST resp_lote */
router.post('/', verificarjwt, (req, res) => {
    resp_lote.create(req, res);
});

/* DELETE resp_lote */
router.delete('/:id', verificarjwt, async (req, res) => {
    resp_lote.delete(req, res);
});


module.exports = router;