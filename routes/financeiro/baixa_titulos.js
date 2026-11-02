var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var baixa = require('../../controllers/financeiro/baixa_titulos');

/* Baixa de títulos a receber e a pagar (ponto único: services/financeiro/baixa/). */

router.get('/destino', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Onde a baixa entra agora: o caixa aberto do usuário ou a conta a informar.' */
	baixa.destino(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Baixa títulos: { tipo: R|P, titulos: [{ codigo, desconto, juros, multa, valor_pago }], data, especie: D|X, conta, conta_pix, historico }. Com o caixa do usuário aberto, entra no caixa; sem caixa, na conta. Permissões 102.08 (receber) e 115.07 (pagar; 115.15 para não aprovados).' */
	baixa.baixar(req, res);
});
router.post('/estorno', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Estorna a baixa de um título: { tipo: R|P, codigo }. Permissões 102.09 (receber) e 115.08 (pagar).' */
	baixa.estornar(req, res);
});

module.exports = router;
