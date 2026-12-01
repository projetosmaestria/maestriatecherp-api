const express = require('express');
const router = express.Router();
const controller = require('../../controllers/enderecamento/vinculo_prod_ender_requisicao');
const verificarjwt = require('../../middlewares/verificarjwt');

router.get('/', verificarjwt, controller.index);
router.post('/', verificarjwt, controller.create);
router.put('/:id/finalizar', verificarjwt, controller.finish);

module.exports = router;
