const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const controller = require('../../controllers/enderecamento/enderecamento_setor');

router.get('/', verificarjwt, controller.index);
// Catálogo do filtro avançado (antes de /:id)
router.get('/filtros', verificarjwt, controller.filtros);
router.get('/:id', verificarjwt, controller.show);
router.post('/', verificarjwt, controller.create);
router.put('/:id', verificarjwt, controller.update);
router.delete('/:id', verificarjwt, controller.delete);

module.exports = router;
