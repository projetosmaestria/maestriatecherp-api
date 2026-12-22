const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const c = require('../../controllers/editora/relatorios');

/* Editora > Relatórios gerenciais > Panorama financeiro (017.08) */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Relatórios']
	   #swagger.description = 'Contratos, notas e recebimentos por grupo. Obrigatórios: cadastro_inicio, cadastro_fim, situacoes e grupos (EDITORA, PEDAGOGICO, OUTROS). Opcionais: empresa, transacoes (empresa/código), itens=S, sintetico=S. Exige 017.08.' */
	c.panorama(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Relatórios']
	   #swagger.description = 'Situações, grupos, empresas e transações do panorama. Exige 017.08.' */
	c.panoramaOpcoes(req, res);
});

module.exports = router;
