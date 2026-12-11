var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var corretor = require("../../controllers/compra/corretor_lotes");

/* GET empresas e setores liberados, tipo do controle e limite */
router.get('/opcoes', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de lotes/séries']
	corretor.opcoes(req, res);
});

/* GET prévia: saldo de cada lote no setor × saldo pelos movimentos de lote */
router.get('/saldos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de lotes/séries']
	// #swagger.description = 'produto (obrigatório, com "Controla lote/série"), filial, setor. Linhas com situacao corrigir | ok | sem_movimento e o resumo por setor (saldo do produto × soma dos lotes antes e depois). Permissão 379.01.'
	corretor.saldos(req, res);
});

/* POST corrige o saldo dos lotes marcados */
router.post('/saldos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de lotes/séries']
	// #swagger.description = '{ produto, filial, setor, linhas: [{ setor, lote_serie }], observacao }: apura de novo e grava o saldo pelos movimentos das linhas marcadas que ainda diferem. 409 quando nenhuma difere mais. Permissão 379.02.'
	corretor.corrigirSaldos(req, res);
});

/* GET movimentos do produto sem lote/série ligado */
router.get('/movimentos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de lotes/séries']
	// #swagger.description = 'produto (obrigatório), filial, setor, data_inicial, data_final, ent_sai (E | S), tipo. Do mais antigo para o mais novo. Permissão 379.01.'
	corretor.movimentos(req, res);
});

/* POST liga lotes/séries ao movimento e ajusta o saldo do lote no setor */
router.post('/movimentos/:codigo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de lotes/séries']
	// #swagger.description = '{ lotes: [{ lote_serie, quantidade }], observacao }: lotes já cadastrados do produto, soma = quantidade do movimento (unidade do documento), série vale 1, saída exige saldo do lote no setor. Permissão 379.02.'
	corretor.vincular(req, res);
});

module.exports = router;
