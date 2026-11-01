var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var controller = require("../../controllers/compra/desbloqueio_produtos");

/* Compras > Custos e preços > Desbloqueio de produtos (permissão 302.01 em todas as rotas) */

/* GET produtos com o novo custo (filtros da tela, filtro avançado de produtos, somente_total) */
router.get('/', verificarjwt, (req, res) => controller.index(req, res));

/* GET catálogo das colunas da grid */
router.get('/colunas', verificarjwt, (req, res) => controller.catalogoColunas(req, res));

/* GET prévia de um produto: custo atual → novo e preços de cada tabela antes → depois */
router.get('/:id/previa', verificarjwt, (req, res) => controller.previa(req, res));

/* POST prévia de vários produtos (exportação), até 500 */
router.post('/previa', verificarjwt, (req, res) => controller.previaVarios(req, res));

/* POST efetiva o desbloqueio (até 500 na hora; acima, segundo plano com notificação) */
router.post('/', verificarjwt, (req, res) => controller.efetivar(req, res));

module.exports = router;
