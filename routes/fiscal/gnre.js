const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const gnre = require('../../controllers/fiscal/gnre');

/* Empresas > Parâmetros da empresa > aba GNRE. As guias de cada nota ficam em gnre_faturamento.js. */

router.get('/parametros/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - GNRE']
	   #swagger.description = 'Parâmetros da GNRE da empresa: ambiente, último lote transmitido e padrões por UF de destino, com as opções dos cadastros GNRE. Exige 315.03.' */
	gnre.parametros(req, res);
});
router.put('/parametros/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - GNRE']
	   #swagger.description = 'Grava o ambiente, o último lote e a lista completa de padrões por UF (uma linha por UF; a UF que não vier é retirada). Exige 315.03.'
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { ambiente: 'HOMOLOGACAO', ultimo_lote: 0, padroes: [{ uf: 'PR', tipo_imposto: 'ICMS', receita: 1, documento: 1, produto: 1, detalhamento: 1, transmitir_ie: 'N' }] } } */
	gnre.gravarParametros(req, res);
});

module.exports = router;
