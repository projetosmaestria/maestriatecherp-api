const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const item = require('../../controllers/geral/item_lista_servico');

/* Venda e Faturamento > Tributações > Itens da lista de serviços (LC 116/03) (permissão 380). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da lista de serviços']
	   #swagger.description = `Itens da lista de serviços da LC 116/03 (publico.lista_servicos) pela ordem do item, com o código do serviço no
	   município e os códigos de tributação do município (principal.tributacao_municipio). Filtros: texto (descrição, item em qualquer formato,
	   código no município, código de tributação; número também no código), avancado, colunas, ordem, offset, limit, somente_total=1. Exige 380.01.` */
	item.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da lista de serviços']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e o que o banco tem (código no município e códigos de tributação).' */
	item.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da lista de serviços']
	   #swagger.description = 'Item completo: item da LC 116, descrição, código no município, códigos de tributação (cada um com onde é usado) e onde o item é usado. Exige 380.01.' */
	item.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da lista de serviços']
	   #swagger.description = 'Novo item (mesmo formato do GET /:id; tributacoes = [{ codigo, descricao }]). Recusa (409) o item da LC 116 repetido. Exige 380.02.' */
	item.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da lista de serviços']
	   #swagger.description = 'Altera o item (o item da LC 116 não muda; tributacoes com o id para manter cada código). Recusa (409) tirar código de tributação usado. Exige 380.03.' */
	item.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da lista de serviços']
	   #swagger.description = 'Exclui os itens (códigos separados por vírgula, tudo ou nada) com os códigos de tributação. Recusa (409) item usado em documentos, regras, tipos de serviço ou serviços. Exige 380.04.' */
	item.delete(req, res);
});

module.exports = router;
