const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const modelo = require('../../controllers/vendas/modelo_produto');

/* Venda e Faturamento > Produtos > Modelos de produto (permissões de Produtos 009). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Modelos de produto']
	   #swagger.description = 'Modelos (publico.modelo_produto) em ordem de descrição, só os ativos salvo mostrar_inativos=1. Filtros: texto, avancado, colunas, ordem, offset, limit, somente_total=1. Exige 009.01.' */
	modelo.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Modelos de produto']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos.' */
	modelo.filtros(req, res);
});
router.post('/inativar/:ids', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Modelos de produto']
	   #swagger.description = 'Inativa (códigos separados por vírgula, tudo ou nada). Exige 009.03.' */
	modelo.inativar(req, res);
});
router.post('/reativar/:ids', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Modelos de produto']
	   #swagger.description = 'Reativa (códigos separados por vírgula, tudo ou nada). Exige 009.03.' */
	modelo.reativar(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Modelos de produto']
	   #swagger.description = 'Modelo com a quantidade de produtos e exemplos. Exige 009.01.' */
	modelo.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Modelos de produto']
	   #swagger.description = 'Novo: descricao, ativo (S/N). Recusa (409) descrição repetida. Exige 009.03.' */
	modelo.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Modelos de produto']
	   #swagger.description = 'Altera descrição e situação (a data de cadastro não muda). Exige 009.03.' */
	modelo.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Modelos de produto']
	   #swagger.description = 'Exclui (códigos separados por vírgula, tudo ou nada). Recusa (409) os usados em produtos. Exige 009.03.' */
	modelo.delete(req, res);
});

module.exports = router;
