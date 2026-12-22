const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const c = require('../../controllers/editora/relatorios');

/* Editora > Relatórios gerenciais > Exportar contratos (017.64) */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Relatórios']
	   #swagger.description = 'Contratos (e notas de serviço sem pedido) para planilha. Filtros: cadastro_inicio, cadastro_fim, periodico, status, curso, vendedor_contrato, vendedor_cliente, produtos, servicos, limit (0 = todos) e offset. Exige 017.64.' */
	c.exportar(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Relatórios']
	   #swagger.description = 'Periódicos, status, cursos e colunas da exportação. Exige 017.64.' */
	c.exportarOpcoes(req, res);
});

module.exports = router;
