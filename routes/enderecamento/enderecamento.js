const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const controller = require('../../controllers/enderecamento/enderecamento');

router.get('/', verificarjwt, controller.index);
// Catálogo do filtro avançado (antes de /:id)
router.get('/filtros', verificarjwt, controller.filtros);
router.get('/:id', verificarjwt, controller.show);
router.post('/', verificarjwt, controller.create);
// Etiquetas dos endereços marcados ou dos filtrados (1039.05; PDF do configurador de etiquetas)
router.post('/etiquetas', verificarjwt, controller.etiquetas);
router.put('/:id', verificarjwt, controller.update);
router.delete('/:id', verificarjwt, controller.delete);

module.exports = router;
