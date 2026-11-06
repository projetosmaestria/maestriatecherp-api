const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const apontamento = require('../../controllers/ppcp/apontamento');

/* GET lista de motivos de pausa (cad_status) */
router.get('/motivos-parada', verificarjwt, (req, res) => {
    apontamento.listarMotivosParada(req, res);
});

/* GET consulta de operação pelo código de barras */
router.get('/barras/:codBarras', verificarjwt, (req, res) => {
    apontamento.buscarPorCodigoBarras(req, res);
});

/* GET consulta de operação pelo RFID da OP: etapa da célula do usuário logado (cad_vend.CELULA_TRABALHO) */
router.get('/rfid/:hex', verificarjwt, (req, res) => {
    apontamento.buscarPorRfid(req, res);
});

/* DELETE excluir entrada de material */
router.delete('/entradas/:id', verificarjwt, (req, res) => {
    apontamento.excluirEntrada(req, res);
});

/* POST finalizar apontamento de tempo */
router.post('/apontamentos/:id/finalizar', verificarjwt, (req, res) => {
    apontamento.finalizarApontamento(req, res);
});

/* DELETE excluir apontamento de tempo */
router.delete('/apontamentos/:id', verificarjwt, (req, res) => {
    apontamento.excluirApontamento(req, res);
});

/* POST finalizar parada */
router.post('/paradas/:id/finalizar', verificarjwt, (req, res) => {
    apontamento.finalizarParada(req, res);
});

/* GET lista de entradas de material da operação */
router.get('/:codBarras/entradas', verificarjwt, (req, res) => {
    apontamento.listarEntradas(req, res);
});

/* POST registrar entrada de material da operação */
router.post('/:codBarras/entradas', verificarjwt, (req, res) => {
    apontamento.criarEntrada(req, res);
});

/* GET lista de apontamentos de tempo da operação */
router.get('/:codBarras/apontamentos', verificarjwt, (req, res) => {
    apontamento.listarApontamentos(req, res);
});

/* POST iniciar apontamento de tempo da operação */
router.post('/:codBarras/apontamentos', verificarjwt, (req, res) => {
    apontamento.iniciarApontamento(req, res);
});

/* GET lista de paradas da operação */
router.get('/:codBarras/paradas', verificarjwt, (req, res) => {
    apontamento.listarParadas(req, res);
});

/* POST registrar parada da operação */
router.post('/:codBarras/paradas', verificarjwt, (req, res) => {
    apontamento.criarParada(req, res);
});

module.exports = router;
