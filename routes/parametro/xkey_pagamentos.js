const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const xkeyPagamentos = require('../../controllers/parametro/integracao_xkey_pagamentos');

/* Integração com o XKEY Pagamentos: a configuração fica em /empresa/:id/integracao_xkey_pagamentos. */

router.get('/ativa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Se alguma empresa liberada ao usuário tem o XKEY Pagamentos ligado: { ativa }. O tipo de recebimento mostra o cartão &quot;Link de pagamento&quot; só quando ativa.' */
	xkeyPagamentos.ativa(req, res);
});

module.exports = router;
