var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dispositivo_model = require("../../controllers/geral/dispositivo_model");

/* GET dispositivo_models */
router.get('/', verificarjwt, (req, res) => {
    dispositivo_model.index(req, res);
});

/* GET dispositivo_model */
router.get('/:id', verificarjwt, (req, res) => {
    dispositivo_model.read(req, res);
});

/* PUT dispositivo_model */
router.put('/:id', verificarjwt, (req, res) => {
    dispositivo_model.update(req, res);
});

/* POST dispositivo_model */
router.post('/', verificarjwt, (req, res) => {
    dispositivo_model.create(req, res);
});

/* DELETE dispositivo_model */
router.delete('/:id', verificarjwt, async (req, res) => {
    dispositivo_model.delete(req, res);
});

module.exports = router;
