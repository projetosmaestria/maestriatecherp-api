const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_ppcp');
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
router.post('/', verificarjwt, exigir('1008.02'), (req, res) => {
    motivoPerda.create(req, res);
});

/* PUT motivo_perda */
router.put('/:id', verificarjwt, exigir('1008.03'), (req, res) => {
    motivoPerda.update(req, res);
});

/* DELETE motivo_perda */
router.delete('/:id', verificarjwt, exigir('1008.04'), (req, res) => {
    motivoPerda.delete(req, res);
});

module.exports = router;
