const express = require('express');
const router = express.Router();
const controller = require('../../controllers/enderecamento/vinculo_prod_enderecamento');

router.get('/', controller.index);
router.post('/sync', controller.sync);
router.delete('/:id', controller.deleteByEnderecamento);

router.get('/por_codigo_barras/:barcode', controller.getByProductBarcode);

module.exports = router;
