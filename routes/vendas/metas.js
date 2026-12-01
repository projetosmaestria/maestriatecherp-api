var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var metas = require("../../controllers/vendas/metas");

/* GET metas */
router.get('/', verificarjwt, (req, res) => {
    metas.index(req, res);
});

/* GET meta por id */
router.get('/:id', verificarjwt, (req, res) => {
    metas.read(req, res);
});

/* PUT meta */
router.put('/:id', verificarjwt, (req, res) => {
    metas.update(req, res);
});

/* POST meta */
router.post('/', verificarjwt, (req, res) => {
    metas.create(req, res);
});

/* DELETE meta */
router.delete('/:id', verificarjwt, async (req, res) => {
    metas.delete(req, res);
});

module.exports = router;
