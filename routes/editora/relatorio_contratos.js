const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const c = require('../../controllers/editora/relatorios');

/* Editora > Relatórios gerenciais > Relatórios de contrato (017.08) */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Relatórios']
	   #swagger.description = 'Relatório de contratos. modelo: ANALITICO, PRIMEIRO_ENVIO, SINTETICO_DATA ou SINTETICO_CLIENTE. Filtros: cadastro, aprovacao, cancelamento, vigencia e assinatura (_inicio e _fim), empresa, cliente, responsavel, vendedor, captador, operador, situacoes, status, periodico, inadimplentes=S, exibir, agrupar, ordenar. Sem 019.26 traz só os contratos do usuário. Exige 017.08.' */
	c.contratos(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Relatórios']
	   #swagger.description = 'Modelos, listas, agrupamentos, situações, status, periódicos e empresas do relatório. Exige 017.08.' */
	c.contratosOpcoes(req, res);
});

module.exports = router;
