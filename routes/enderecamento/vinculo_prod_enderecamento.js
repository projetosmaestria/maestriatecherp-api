const express = require('express');
const router = express.Router();
const controller = require('../../controllers/enderecamento/vinculo_prod_enderecamento');

router.get('/', controller.index);
router.post('/sync', controller.sync);
router.delete('/:id', controller.deleteByEnderecamento);

module.exports = router;
