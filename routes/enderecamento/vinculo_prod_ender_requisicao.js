const express = require('express');
const router = express.Router();
const controller = require('../../controllers/enderecamento/vinculo_prod_ender_requisicao');

router.get('/', controller.index);
router.post('/', controller.create);
router.put('/:id/finalizar', controller.finish);

module.exports = router;
