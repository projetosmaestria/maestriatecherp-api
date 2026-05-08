const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const controller = require('../../controllers/enderecamento/enderecamento_produto');

router.get('/', verificarjwt, controller.index);
router.get('/:id', verificarjwt, controller.show);
router.post('/', verificarjwt, controller.create);
router.put('/:id', verificarjwt, controller.update);
router.delete('/:id', verificarjwt, controller.delete);

router.get('/por_codigo_barras/:barcode', verificarjwt, controller.getByProductBarcode);

module.exports = router;
