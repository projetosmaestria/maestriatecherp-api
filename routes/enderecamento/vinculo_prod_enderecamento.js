const express = require('express');
const router = express.Router();
const controller = require('../../controllers/enderecamento/vinculo_prod_enderecamento');
const verificarjwt = require('../../middlewares/verificarjwt');

router.get('/', verificarjwt, controller.index);
router.post('/sync', verificarjwt, controller.sync);
// Marca (ou desmarca) o endereço principal do produto no setor de estoque
router.put('/principal', verificarjwt, controller.principal);
router.delete('/:id', verificarjwt, controller.deleteByEnderecamento);

router.get('/por_codigo_barras/:barcode', verificarjwt, controller.getByProductBarcode);

module.exports = router;
