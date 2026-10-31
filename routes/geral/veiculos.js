var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var veiculos = require("../../controllers/geral/veiculos");

/* GET veiculos */
router.get('/', verificarjwt, (req, res) => {
    veiculos.index(req, res);
});

/* Observações do veículo (obs_vei) */
/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	veiculos.filtros(req, res);
});

router.get('/:id/observacoes', verificarjwt, (req, res) => {
    veiculos.observacoes(req, res);
});

router.post('/:id/observacoes', verificarjwt, (req, res) => {
    veiculos.incluirObservacao(req, res);
});

router.delete('/:id/observacoes/:obs', verificarjwt, (req, res) => {
    veiculos.excluirObservacao(req, res);
});

/* GET veiculos */
/* Prévia e "Mais ações" da listagem */
router.get('/:id/resumo', verificarjwt, (req, res) => veiculos.resumo(req, res));
router.get('/:id/ordens_servico', verificarjwt, (req, res) => veiculos.ordensServico(req, res));

router.get('/:id', verificarjwt, (req, res) => {
    veiculos.read(req, res);
});

/* PUT veiculos */
router.put('/:id', verificarjwt, (req, res) => {
    veiculos.update(req, res);
});

/* POST veiculos */
router.post('/', verificarjwt, (req, res) => {
    veiculos.create(req, res);
});

/* DELETE veiculos */
router.delete('/:id', verificarjwt, async (req, res) => {
    veiculos.delete(req, res);
});

module.exports = router;
