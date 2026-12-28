const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const acerto = require('../../controllers/vendas/acerto_ambulante');

/* Vendas > Acerto de Venda Ambulante (sem permissão própria, como no desktop). As rotas fixas vêm antes de /:id. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Acerto de Venda Ambulante']
	   #swagger.description = 'Setores ativos, despesas cadastradas (Composição de Venda Ambulante) e situações.' */
	acerto.opcoes(req, res);
});
router.get('/produtos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Acerto de Venda Ambulante']
	   #swagger.description = 'Produtos do setor com estoque e o preço da tabela padrão (setor, acerto). A contagem começa igual ao estoque.' */
	acerto.produtos(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Acerto de Venda Ambulante']
	   #swagger.description = 'Campos do filtro avançado (tipo, opções e operadores) e os filtros prontos da tela.' */
	acerto.filtros(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Acerto de Venda Ambulante']
	   #swagger.description = 'Acertos (texto: código, vendedor ou apelido; situacoes: A,I,F, padrão A; avancado (filtro avançado, JSON), somente_total=1 (só a contagem), ordem, offset, limit -1 = todos).' */
	acerto.index(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Acerto de Venda Ambulante']
	   #swagger.description = 'Acerto completo: cabeçalho, produtos do setor calculados, despesas e totais.' */
	acerto.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Acerto de Venda Ambulante']
	   #swagger.description = 'Novo acerto { data, vendedor, setor, observacao, produtos: [{ produto, contagem, desconto }], despesas: [{ codigo, valor }], total_produtos, total_descontos }.' */
	acerto.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Acerto de Venda Ambulante']
	   #swagger.description = 'Altera o acerto (mesmo corpo). Finalizado ou faturado: só despesas e observação.' */
	acerto.update(req, res);
});
router.post('/:id/finalizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Acerto de Venda Ambulante']
	   #swagger.description = 'Finaliza o acerto em aberto.' */
	acerto.finalizar(req, res);
});
router.post('/:id/estornar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Acerto de Venda Ambulante']
	   #swagger.description = 'Estorna a finalização (o faturado não volta).' */
	acerto.estornar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Acerto de Venda Ambulante']
	   #swagger.description = 'Exclui o acerto em aberto, com as despesas e os produtos.' */
	acerto.delete(req, res);
});

module.exports = router;
