const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const alteracao = require('../../controllers/vendas/produto_alteracao');

/* Venda e Faturamento > Produtos > Alteração dinâmica de produtos (363.01; gravar exige também 009.03). */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Alteração dinâmica de produtos']
	   #swagger.description = 'Produtos para escolher. Filtros: texto, grupo, subgrupo, marca, categoria, modelo, ativo, tipo, grade (S, N ou o código), avancado (catálogo da tela Produtos), colunas, ordem, offset, limit, somente_total=1. Exige 363.01.' */
	alteracao.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Alteração dinâmica de produtos']
	   #swagger.description = 'Campos disponíveis no banco, filiais Precode e Xkey Marketplace, centros de distribuição, características e grades. Exige 363.01.' */
	alteracao.opcoes(req, res);
});
router.post('/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Alteração dinâmica de produtos']
	   #swagger.description = 'De → para por produto: { selecao: { codigos } | { filtros }, alteracoes, offset, limit, somente }. Exige 363.01 e 009.03.' */
	alteracao.previa(req, res);
});
router.post('/pendencias', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Alteração dinâmica de produtos']
	   #swagger.description = 'Pendências manuais: { selecao, tipo: plug4_produto | plug4_foto | plug4_estoque | precode_estoque, empresa }. Exige 363.01.' */
	alteracao.pendencias(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Alteração dinâmica de produtos']
	   #swagger.description = 'Efetiva a alteração (tudo ou nada) e gera as pendências das integrações. Mesmo corpo da prévia. Exige 363.01 e 009.03.' */
	alteracao.efetivar(req, res);
});

module.exports = router;
