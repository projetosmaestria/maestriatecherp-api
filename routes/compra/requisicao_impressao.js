const express = require('express');
const verificarTokenApi = require('../../middlewares/verificar_token_api');
const requisicaoImpressao = require('../../controllers/compra/requisicao_impressao');

const router = express.Router();

/* POST dados das requisições de transferência ainda não impressas (só token da aplicação, sem JWT) */
router.post('/pendentes', verificarTokenApi, (req, res) => requisicaoImpressao.pendentes(req, res));

/* POST dados de uma requisição de transferência (não marca nada: serve para testar e reimprimir) */
router.post('/dados', verificarTokenApi, (req, res) => requisicaoImpressao.dados(req, res));

/* POST marca a requisição como impressa (409 se já estava) */
router.post('/marcar', verificarTokenApi, (req, res) => requisicaoImpressao.marcar(req, res));

/* POST desfaz a marca feita há pouco (a impressão falhou) */
router.post('/desmarcar', verificarTokenApi, (req, res) => requisicaoImpressao.desmarcar(req, res));

module.exports = router;
