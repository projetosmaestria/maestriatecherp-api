const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const excecao = require('../../controllers/vendas/excecao_bloqueio');

/* Venda e Faturamento > Cadastros > Exceções de bloqueio de vendas (permissão 361). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exceções de bloqueio de vendas']
	   #swagger.description = `Exceções (principal.regras_liberacao) com o resumo das dimensões, das etapas e das condições. Filtros: texto
	   (descrição; número também no código), situacao (S ativas, N inativas), avancado, colunas, ordem, offset, limit, somente_total=1. Exige 361.01.` */
	excecao.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exceções de bloqueio de vendas']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos, as dimensões de aplicação, as etapas e as opções dos campos.' */
	excecao.filtros(req, res);
});
router.get('/busca/:dimensao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exceções de bloqueio de vendas']
	   #swagger.description = 'Busca de itens para as listas de aplicação (dimensão e lista como em /filtros): texto, offset, limit. Devolve { total, data: [{ codigo, aux, nome, detalhe }] }.' */
	excecao.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exceções de bloqueio de vendas']
	   #swagger.description = 'Exceção completa: situação, aplicação (cada dimensão com os itens e nomes), etapas e condições. Exige 361.01.' */
	excecao.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exceções de bloqueio de vendas']
	   #swagger.description = 'Nova exceção (mesmo formato do GET /:id). Recusa (409) a exceção equivalente a outra ativa. Exige 361.02.' */
	excecao.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exceções de bloqueio de vendas']
	   #swagger.description = 'Altera a exceção (mesmo corpo do POST). Exige 361.03.' */
	excecao.update(req, res);
});
router.patch('/:id/situacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exceções de bloqueio de vendas']
	   #swagger.description = 'Ativa ou inativa as exceções (códigos separados por vírgula; corpo { ativo: &quot;S&quot; | &quot;N&quot; }), tudo ou nada. Exige 361.03.' */
	excecao.situacao(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exceções de bloqueio de vendas']
	   #swagger.description = 'Exclui as exceções (códigos separados por vírgula, tudo ou nada), com os itens. Recusa (409) a exceção gravada em orçamentos ou notas. Exige 361.04.' */
	excecao.delete(req, res);
});

module.exports = router;
