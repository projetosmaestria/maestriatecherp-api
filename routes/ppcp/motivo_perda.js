const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const motivoPerda = require('../../controllers/ppcp/motivo_perda');

/* GET motivo_perda lista */
router.get('/', verificarjwt, (req, res) => {
    motivoPerda.index(req, res);
});

/* GET motivo_perda por ID */
router.get('/:id', verificarjwt, (req, res) => {
    motivoPerda.read(req, res);
});

/* POST motivo_perda */
router.post('/', verificarjwt, (req, res) => {
    motivoPerda.create(req, res);
});

/* PUT motivo_perda */
router.put('/:id', verificarjwt, (req, res) => {
    motivoPerda.update(req, res);
});

/* DELETE motivo_perda */
router.delete('/:id', verificarjwt, (req, res) => {
    motivoPerda.delete(req, res);
});

module.exports = router;
