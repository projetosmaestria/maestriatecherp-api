const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const controller = require('../../controllers/vendas/fotos_separacao');

router.get('/', verificarjwt, controller.list);
router.post('/', verificarjwt, controller.create);
router.delete('/:id', verificarjwt, controller.delete);

module.exports = router;
