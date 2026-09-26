const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const controller = require('../../controllers/vendas/movimento_pro_orca');

router.get('/', verificarjwt, controller.list);
router.get('/pendentes', verificarjwt, controller.listarPendentes);
router.get('/itens/:orcamento_id/:sequencia', verificarjwt, controller.obterItens);
router.post('/separacao', verificarjwt, controller.salvarSeparacao);
router.post('/separacao-efetiva', verificarjwt, controller.salvarSeparacaoEfetiva);
router.post('/', verificarjwt, controller.salvarSeparacao);

module.exports = router;
