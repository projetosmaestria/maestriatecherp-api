const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const carac = require('../../controllers/vendas/caracteristica_cadastro');

/* Venda e Faturamento > Cadastros > Produtos > Características (permissão 079). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Características de produtos']
	   #swagger.description = 'Características (publico.caracteristicas) com o uso. Filtros: texto (descrição, reduzida, unidade; número também no código), avancado, colunas, ordem, offset, limit, somente_total=1. Exige 079.01.' */
	carac.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Características de produtos']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos, tipos e limites dos campos.' */
	carac.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Características de produtos']
	   #swagger.description = 'Característica com o uso em produtos, padronizados e orçamentos e exemplos de produtos. Exige 079.01.' */
	carac.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Características de produtos']
	   #swagger.description = 'Nova característica: descricao, descricao_reduzida, unidade, tipo (NUMERO|TEXTO). Recusa (409) descrição + unidade repetidas. Exige 079.02.' */
	carac.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Características de produtos']
	   #swagger.description = 'Altera (mesmo corpo do POST). Recusa (409) a troca para numérico com valores em texto nos produtos/padronizados. Exige 079.03.' */
	carac.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Características de produtos']
	   #swagger.description = 'Exclui (códigos separados por vírgula, tudo ou nada). Recusa (409) as em uso ou no cálculo de peso/volume. Exige 079.04.' */
	carac.delete(req, res);
});

module.exports = router;
