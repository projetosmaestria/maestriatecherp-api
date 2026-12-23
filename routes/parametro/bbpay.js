const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const bbpay = require('../../controllers/parametro/integracao_bbpay');

/* Integração com o BB Pay (Banco do Brasil): a configuração fica em /empresa/:id/integracao_bbpay. */

router.get('/ativa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Se alguma empresa liberada ao usuário tem o BB Pay ligado: { ativa }. O tipo de recebimento mostra o cartão &quot;BB Pay&quot; só quando ativa.' */
	bbpay.ativa(req, res);
});

module.exports = router;
