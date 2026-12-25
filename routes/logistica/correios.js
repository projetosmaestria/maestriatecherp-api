const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const correios = require('../../controllers/logistica/correios');

router.post('/etiquetas/pdf', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'PDF único (base64 em <code>pdf</code>) com as etiquetas dos Correios de até 50 faturamentos, na ordem enviada. Não gera etiqueta: as notas sem etiqueta ou com o PDF ainda não pronto vêm em <code>falhas</code>, com o motivo. Exige 433.20.'
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { notas: [1, 2] } } */
	correios.lote(req, res);
});

module.exports = router;
