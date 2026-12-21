const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const nextop = require('../../controllers/parametro/integracao_nextop');

/* Integração com a Nextop: a configuração fica em /empresa/:id/integracao_nextop. */

router.get('/ativa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Se alguma empresa liberada ao usuário tem a Nextop ligada: { ativa }. Os cadastros mostram os campos da integração (ex.: &quot;Espécie na Nextop&quot; no tipo de recebimento) só quando ativa.' */
	nextop.ativa(req, res);
});

module.exports = router;
