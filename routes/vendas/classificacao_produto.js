const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const classif = require('../../controllers/vendas/classificacao_produto');

/* Venda e Faturamento > Produtos > Classificação de produtos (permissão 009.41). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Classificação de produtos']
	   #swagger.description = 'Classificações (publico.classificacao_produto) em ordem de código, com nível e caminho dos pais. Só as ativas, salvo mostrar_inativas=1. Filtros: texto, abaixo_de (código), avancado, colunas, ordem, offset, limit, somente_total=1.' */
	classif.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Classificação de produtos']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e a máscara do código.' */
	classif.filtros(req, res);
});
router.get('/sugerir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Classificação de produtos']
	   #swagger.description = 'Próximo código livre abaixo da classificação pai (?pai=; sem pai: 1º nível).' */
	classif.sugerir(req, res);
});
router.get('/ajuste', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Classificação de produtos']
	   #swagger.description = 'Plano do &quot;Ajustar estrutura&quot; (só leitura): mudanças de código, nível e pai, e os conflitos.' */
	classif.previaAjuste(req, res);
});
router.post('/ajuste', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Classificação de produtos']
	   #swagger.description = 'Aplica o ajuste de estrutura numa transação; os conflitos ficam como estão.' */
	classif.aplicarAjuste(req, res);
});
router.post('/inativar/:ids', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Classificação de produtos']
	   #swagger.description = 'Inativa (o Excluir do desktop), tudo ou nada: sem classificações ativas abaixo e sem produtos.' */
	classif.inativar(req, res);
});
router.post('/reativar/:ids', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Classificação de produtos']
	   #swagger.description = 'Reativa, tudo ou nada: a classificação pai precisa estar ativa.' */
	classif.reativar(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Classificação de produtos']
	   #swagger.description = 'Classificação com o caminho, o uso, as classificações logo abaixo e alguns produtos.' */
	classif.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Classificação de produtos']
	   #swagger.description = 'Nova: codigo (no padrão da máscara; o pai é o prefixo) e nome. Recusa (409) código ou nome repetidos.' */
	classif.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Classificação de produtos']
	   #swagger.description = 'Altera nome e situação (o código não muda). Inativar/reativar seguem as mesmas regras das rotas próprias.' */
	classif.update(req, res);
});

module.exports = router;
