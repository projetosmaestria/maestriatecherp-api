const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const controller = require('../../controllers/vendas/caixa_carrinho');

router.use((req, res, next) => {
    console.log(`[API caixa_carrinho] ${req.method} ${req.originalUrl || req.url}`);
    next();
});

router.get('/', verificarjwt, controller.listar);
router.get('/filtros', verificarjwt, controller.filtros);
router.post('/', verificarjwt, controller.criar);
router.post('/vincular', verificarjwt, controller.vincular);
router.post('/desvincular', verificarjwt, controller.desvincular);
router.post('/:id/liberar', verificarjwt, controller.liberar);
router.get('/usuario-atual', verificarjwt, controller.obterEmUsoUsuario);
router.get('/meu-vinculo', verificarjwt, controller.obterEmUsoUsuario);
router.get('/buscar-codigo/:codigo', verificarjwt, controller.buscarPorCodigo);
router.get('/:id/historico', verificarjwt, controller.obterHistorico);
router.get('/:id/resumo', verificarjwt, controller.resumo);
router.get('/:id', verificarjwt, controller.obterPorId);
router.put('/:id', verificarjwt, controller.atualizar);
router.delete('/:id', verificarjwt, controller.remover);

module.exports = router;
