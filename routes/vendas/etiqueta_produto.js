const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const etiqueta = require('../../controllers/vendas/etiqueta_produto');

/* Venda e Faturamento > Produtos > Etiquetas do produto (permissões de Produtos 009). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Etiquetas do produto']
	   #swagger.description = 'Etiquetas (publico.imagem) com a imagem em data URI, medidas e uso. Filtros: texto (descrição, arquivo; número também no código), avancado, colunas, ordem, offset, limit, somente_total=1, exportacao=1 (sem imagem). Exige 009.01.' */
	etiqueta.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Etiquetas do produto']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e os limites (bytes da imagem, descrição).' */
	etiqueta.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Etiquetas do produto']
	   #swagger.description = 'Etiqueta com a imagem, as medidas e o uso em produtos. Exige 009.01.' */
	etiqueta.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Etiquetas do produto']
	   #swagger.description = 'Nova: descricao, nome_arquivo, imagem (BMP monocromático em base64 ou data URI, até 65.535 bytes). Exige 009.03.' */
	etiqueta.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Etiquetas do produto']
	   #swagger.description = 'Altera a descrição e, se vier, a imagem. Exige 009.03.' */
	etiqueta.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Etiquetas do produto']
	   #swagger.description = 'Exclui (códigos separados por vírgula, tudo ou nada). Recusa (409) as usadas em produtos. Exige 009.03.' */
	etiqueta.delete(req, res);
});

module.exports = router;
