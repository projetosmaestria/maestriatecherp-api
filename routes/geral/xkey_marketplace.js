const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const xkm = require('../../controllers/geral/xkey_marketplace');

/*
 * Vendas > Integração Xkey Marketplace: :cadastro = categorias | subcategorias | canais.
 * Canais Vendas exige 489.01-.04 (como o desktop); Categorias e SubCategorias, só o login. As rotas fixas vêm antes de /:id.
 */

router.get('/:cadastro', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Xkey Marketplace']
	   #swagger.description = `Listagem do cadastro (categorias | subcategorias | canais) com o uso de cada registro. Filtros: texto (cada palavra na
	   descrição; número também no código), avancado, ordem, offset, limit (-1 = todos), somente_total=1.` */
	xkm.index(req, res);
});
router.get('/:cadastro/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Xkey Marketplace']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos, o formulário (campos, obrigatórios, opções e padrões) e as permissões do usuário.' */
	xkm.filtros(req, res);
});
router.get('/:cadastro/referencias/:campo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Xkey Marketplace']
	   #swagger.description = 'Busca do campo de referência (categoria da subcategoria, tabela de preço do canal): texto, offset, limit.' */
	xkm.referencias(req, res);
});
router.get('/:cadastro/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Xkey Marketplace']
	   #swagger.description = 'Registro completo, com o uso.' */
	xkm.read(req, res);
});
router.post('/:cadastro', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Xkey Marketplace']
	   #swagger.description = 'Novo registro, com os campos do formulário (GET /:cadastro/filtros).' */
	xkm.create(req, res);
});
router.put('/:cadastro/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Xkey Marketplace']
	   #swagger.description = 'Altera o registro (mesmo corpo do POST).' */
	xkm.update(req, res);
});
router.delete('/:cadastro/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Xkey Marketplace']
	   #swagger.description = 'Exclui os registros (códigos separados por vírgula, tudo ou nada). Recusa (409) o que está em uso.' */
	xkm.delete(req, res);
});

module.exports = router;
