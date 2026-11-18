const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const item = require('../../controllers/geral/item_servico_nbs');

/* Venda e Faturamento > Tributações > Itens da NBS (Nomenclatura Brasileira de Serviços) (permissão 380). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da NBS']
	   #swagger.description = `Itens da NBS (publico.lista_servicos_nbs) pela ordem do código, com o nível na hierarquia (seção, capítulo,
	   posição, subposições, item). Filtros: texto (descrição; código NBS pelo começo, com ou sem pontos; número também no código), avancado,
	   colunas, ordem, offset, limit, somente_total=1. Exige 380.01.` */
	item.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da NBS']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos, os níveis da NBS e os tamanhos das colunas do banco.' */
	item.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da NBS']
	   #swagger.description = 'Item completo: código NBS, descrição, nível, os níveis acima (caminho), quantos códigos estão abaixo e onde o item é usado. Exige 380.01.' */
	item.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da NBS']
	   #swagger.description = 'Novo item ({ codigo_servico_nbs, descricao }; o código aceita pontos ou só os dígitos). Recusa (409) o código repetido. Exige 380.02.' */
	item.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da NBS']
	   #swagger.description = 'Altera a descrição do item (o código NBS não muda, como no desktop). Exige 380.03.' */
	item.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Itens da NBS']
	   #swagger.description = 'Exclui os itens (códigos separados por vírgula, tudo ou nada). Recusa (409) item usado em notas, orçamentos, ordens de faturamento, pré-notas, contratos ou regras de IBS e CBS. Exige 380.04.' */
	item.delete(req, res);
});

module.exports = router;
