var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var controller = require("../../controllers/compra/reajuste_precos");
var planilha = require("../../controllers/compra/reajuste_precos_planilha");

/* Compras > Custos e preços > Reajuste de preços (055.01 em todas as rotas; custos com 009.11; efetivar com 009.22) */

/* GET tabelas liberadas, listas dos filtros, margens adicionais, tipos de ajuste e permissões */
router.get('/opcoes', verificarjwt, (req, res) => controller.opcoes(req, res));

/* GET catálogo das colunas da grid */
router.get('/colunas', verificarjwt, (req, res) => controller.catalogoColunas(req, res));

/* GET notas de entrada das empresas liberadas (filtro "NF de entrada") */
router.get('/notas', verificarjwt, (req, res) => controller.notas(req, res));

/* POST prévia: linhas antes → depois com os ajustes da tela (paginada; resumo; só alteradas; chaves) */
router.post('/previa', verificarjwt, (req, res) => controller.previa(req, res));

/* POST conferência da planilha importada e os ajustes dela */
router.post('/planilha', verificarjwt, (req, res) => planilha.conferir(req, res));

/* POST efetiva (até 1.000 na hora; acima, segundo plano com notificação) */
router.post('/', verificarjwt, (req, res) => controller.efetivar(req, res));

module.exports = router;
