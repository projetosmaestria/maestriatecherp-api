const express = require('express');
const router = express.Router();
const controller = require('../../controllers/vendas/expedicao_separacao');

router.post('/wait-list', controller.addToWaitList);
router.get('/wait-list', controller.getWaitList);
router.post('/release', controller.releaseSeparation);

module.exports = router;
