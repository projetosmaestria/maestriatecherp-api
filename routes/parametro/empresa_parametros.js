const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const controller = require('../../controllers/parametro/empresa_parametros');

router.get('/:empresa_id', verificarjwt, controller.obter);
router.get('/', verificarjwt, controller.obter);
router.post('/', verificarjwt, controller.salvar);
router.put('/', verificarjwt, controller.salvar);

module.exports = router;
