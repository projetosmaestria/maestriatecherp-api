const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const controller = require('../../controllers/vendas/movimento_pro_orca');

router.get('/', verificarjwt, controller.list);
router.get('/pendentes', verificarjwt, controller.listarPendentes);
router.get('/itens/:orcamento_id/:sequencia', verificarjwt, controller.obterItens);
router.get('/historico/:orcamento_id/:sequencia', verificarjwt, controller.obterHistorico);
router.get('/wait-list', verificarjwt, controller.getWaitList);
router.post('/wait-list', verificarjwt, controller.addToWaitList);
router.post('/release', verificarjwt, controller.releaseSeparation);
router.post('/liberar', verificarjwt, controller.liberarSeparacao);
router.post('/cancelar-liberacao', verificarjwt, controller.cancelarLiberacao);
router.post('/separacao', verificarjwt, controller.salvarSeparacao);
router.post('/separacao-efetiva', verificarjwt, controller.salvarSeparacaoEfetiva);
router.get('/separacao-em-andamento-usuario', verificarjwt, controller.obterSeparacaoEmAndamentoUsuario);
router.get('/produtos-app/:orcamento_id', verificarjwt, controller.obterProdutosParaSeparacaoApp);
router.post('/iniciar-app', verificarjwt, controller.iniciarSeparacaoApp);
router.post('/salvar-progresso-app', verificarjwt, controller.salvarProgressoApp);
router.post('/encerrar-app', verificarjwt, controller.encerrarSeparacaoApp);
router.post('/', verificarjwt, controller.salvarSeparacao);

module.exports = router;
