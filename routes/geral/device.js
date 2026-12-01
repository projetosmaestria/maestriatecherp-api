var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var device = require("../../controllers/geral/device");

/* GET device */
router.get('/', verificarjwt, (req, res) => {
    device.index(req, res);
});

/* GET device */
router.get('/:id', verificarjwt, (req, res) => {
    device.read(req, res);
});

/* PUT device */
router.put('/:id', verificarjwt, (req, res) => {
    device.update(req, res);
});

/* POST device */
router.post('/', verificarjwt, (req, res) => {
    device.create(req, res);
});

/* DELETE device */
router.delete('/:id', verificarjwt, async (req, res) => {
    device.delete(req, res);
});

module.exports = router;