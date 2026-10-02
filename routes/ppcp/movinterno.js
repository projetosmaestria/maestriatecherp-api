const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const movinterno = require('../../controllers/ppcp/movinterno');

/* GET lista de movimentações internas */
router.get('/', verificarjwt, (req, res) => {
    movinterno.index(req, res);
});

/* POST gerar solicitação de transferência / pendência em movinterno */
router.post('/transferencia', verificarjwt, (req, res) => {
    movinterno.transferencia(req, res);
});

router.post('/solicitar-transferencia', verificarjwt, (req, res) => {
    movinterno.transferencia(req, res);
});

/* GET movimentação interna por ID */
router.get('/:id', verificarjwt, (req, res) => {
    movinterno.read(req, res);
});

/* POST cadastrar movimentação interna */
router.post('/', verificarjwt, (req, res) => {
    movinterno.create(req, res);
});

/* PUT atualizar movimentação interna */
router.put('/:id', verificarjwt, (req, res) => {
    movinterno.update(req, res);
});

/* DELETE excluir movimentação interna */
router.delete('/:id', verificarjwt, (req, res) => {
    movinterno.delete(req, res);
});

module.exports = router;
