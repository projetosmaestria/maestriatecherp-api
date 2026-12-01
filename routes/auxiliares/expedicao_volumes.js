var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var expedicao_volumes = require("../../controllers/auxiliares/expedicao_volumes");

/* GET expedicao_volumes - Listar com filtros */
router.get('/', verificarjwt, (req, res) => {
    expedicao_volumes.index(req, res);
});

/* GET expedicao_volumes por expedicao */
router.get('/expedicao/:expedicao_id', verificarjwt, (req, res) => {
    expedicao_volumes.getByExpedicao(req, res);
});

/* GET expedicao_volumes por expedicao e produto */
router.get('/expedicao/:expedicao_id/produto/:produto_id', verificarjwt, (req, res) => {
    expedicao_volumes.getByExpedicaoAndProduto(req, res);
});

/* GET expedicao_volumes por ID */
router.get('/:id', verificarjwt, (req, res) => {
    expedicao_volumes.read(req, res);
});

/* PUT expedicao_volumes */
router.put('/:id', verificarjwt, (req, res) => {
    expedicao_volumes.update(req, res);
});

/* POST expedicao_volumes */
router.post('/', verificarjwt, (req, res) => {
    expedicao_volumes.create(req, res);
});

/* DELETE expedicao_volumes */
router.delete('/:id', verificarjwt, (req, res) => {
    expedicao_volumes.delete(req, res);
});

module.exports = router;