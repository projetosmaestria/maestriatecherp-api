var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var { exigir } = require('../../middlewares/permissao_ppcp');
var itemoperacao = require("../../controllers/ppcp/itemoperacao");

/* GET itemoperacao */
router.get('/', verificarjwt, (req, res) => {
    itemoperacao.index(req, res);
});

/* GET itemoperacao por ID */
router.get('/:id', verificarjwt, (req, res) => {
    itemoperacao.read(req, res);
});

/* PUT itemoperacao */
router.put('/:id', verificarjwt, exigir('1007.03'), (req, res) => {
    itemoperacao.update(req, res);
});

/* POST itemoperacao */
router.post('/', verificarjwt, exigir('1007.02'), (req, res) => {
    itemoperacao.create(req, res);
});

/* DELETE itemoperacao */
router.delete('/:id', verificarjwt, exigir('1007.04'), (req, res) => {
    itemoperacao.delete(req, res);
});

module.exports = router;
