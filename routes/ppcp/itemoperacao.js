var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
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
router.put('/:id', verificarjwt, (req, res) => {
    itemoperacao.update(req, res);
});

/* POST itemoperacao */
router.post('/', verificarjwt, (req, res) => {
    itemoperacao.create(req, res);
});

/* DELETE itemoperacao */
router.delete('/:id', verificarjwt, (req, res) => {
    itemoperacao.delete(req, res);
});

module.exports = router;
