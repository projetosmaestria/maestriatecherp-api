const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const pacote = require('../../controllers/fiscal/pacote_xml');

/* Pacote mensal de XML para o contador (permissão 368.01). */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Contábil - Pacote de XML']
	   #swagger.description = 'filial (obrigatória) → envio automático da empresa (NAO_ENVIAR, AVISO_SINO ou EMAIL), dia, destinatários e os últimos envios.' */
	pacote.situacao(req, res);
});
router.post('/gerar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Contábil - Pacote de XML']
	   #swagger.description = '{ filial, mes: AAAA-MM, recebidas: S|N } → .zip (binário) com os XML do mês por tipo de documento, os eventos, as inutilizações e a planilha do que há e do que faltou. O cabeçalho X-Pacote-Resumo traz o resumo (JSON em percent-encoding). Não marca as notas como exportadas.' */
	pacote.gerar(req, res);
});

module.exports = router;
