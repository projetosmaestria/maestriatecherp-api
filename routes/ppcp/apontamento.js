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
    /* #swagger.tags = ['PPCP']
       #swagger.description = 'Operação da ordem de produção pelo código de barras. Com o parâmetro "Entrada automática na operação" ligado, a primeira leitura lança a entrada da operação com a quantidade da ordem; com somente_localizar=1 a consulta não grava nada.'
       #swagger.parameters['somente_localizar'] = { in: 'query', type: 'string', description: '1 = só localiza a operação, sem lançar a entrada automática' } */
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

/* DELETE excluir parada (pausa) */
router.delete('/paradas/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['PPCP']
       #swagger.description = 'Exclui uma pausa da operação. Se ela estava em andamento e não há outra aberta, a operação volta para em andamento. Operação finalizada ou ordem encerrada: 409. Exige 400.09.' */
    apontamento.excluirParada(req, res);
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

/* POST apontamento manual (início e término informados) da operação - Apontamento direto, 400.11 */
router.post('/:codBarras/apontamentos/manual', verificarjwt, (req, res) => {
    apontamento.apontamentoManual(req, res);
});

/* POST finalizar a operação (F10 do Apontamento direto), sem apontamento aberto */
router.post('/:codBarras/finalizar', verificarjwt, (req, res) => {
    apontamento.finalizarOperacao(req, res);
});

/* PUT observação da operação (F9 do Apontamento direto) */
router.put('/:codBarras/observacao', verificarjwt, (req, res) => {
    apontamento.gravarObservacao(req, res);
});

/* GET histórico completo da operação (operação, entradas, apontamentos e pausas) - 065.01 */
router.get('/:codBarras/historico', verificarjwt, (req, res) => {
    apontamento.historico(req, res);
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
