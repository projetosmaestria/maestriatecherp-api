const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const lote = require('../../controllers/vendas/lote_pedido');

/* Venda e Faturamento > Vendas > Formar lote (lotes de orçamentos/pedidos de venda, permissão 331). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = `Lotes de orçamentos/pedidos de venda (principal.lotes_ped), dos mais novos para os mais antigos, com a quantidade
	   de pedidos, o total e o peso. Filtros: situacoes (ABERTO,CONFIRMADO,EM_SEPARACAO,SEPARADO,FECHADO), texto (descrição, entregador,
	   motorista, responsável, veículo; número também no código), avancado, ordem, offset, limit, somente_total=1. Exige 331.01.` */
	lote.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (situações do lote e do pedido, o que cada situação permite).' */
	lote.filtros(req, res);
});
router.get('/pedidos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = `Pedidos para formar o lote, como o desktop: documentos (P pedidos, O orçamentos em aberto), cadastro_de/ate e
	   faturamento_de/ate (AAAA-MM-DD), vendedor, setor, tipo_regiao (R/S) e regiao, uf, situacoes (EA,FP,FI além dos aprovados), pronta_entrega=S,
	   destacados=S, texto e lote (traz também os pedidos do lote). Até 2.000 pedidos. Exige 331.02 ou 331.03.` */
	lote.pedidos(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = 'Lote completo: dados, entrega, filtros usados, pedidos (com a confirmação e os itens) e o que a situação permite. Exige 331.01.' */
	lote.read(req, res);
});
router.get('/:id/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = 'Dados do relatório do lote: por=pedido|produto|servico, quantidade=pedida|separada. Exige 331.06.' */
	lote.relatorio(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = 'Novo lote ({ descricao, entregador, motorista, responsavel, veiculo: { tipo, marca, modelo, placa }, filtros, pedidos: [códigos] }). Recusa (409) pedido de outro lote. Exige 331.02.' */
	lote.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = 'Altera o lote (mesmo corpo do POST; sem &quot;pedidos&quot; os pedidos não mudam; os pedidos só mudam com o lote aberto). Exige 331.03.' */
	lote.update(req, res);
});
router.put('/:id/confirmacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = 'Confirma ou estorna pedidos do lote aberto ({ pedidos: [{ pedido, confirmado, descricao }] }); com todos confirmados o lote passa a &quot;Confirmado&quot;. Exige 331.03.' */
	lote.confirmacao(req, res);
});
router.post('/:id/estornar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = 'Estorna a confirmação do lote confirmado: apaga as confirmações e os endereços reservados e volta a &quot;Aberto&quot;. Exige 331.03.' */
	lote.situacao('estornar')(req, res);
});
router.post('/:id/fechar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = 'Fecha o lote (data de fechamento = hoje). Exige 331.07.' */
	lote.situacao('fechar')(req, res);
});
router.post('/:id/reabrir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = 'Reabre o lote; se ele estava em separação ou separado, zera a separação dos pedidos do lote (exceto os faturados integralmente). Exige 331.07.' */
	lote.situacao('reabrir')(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Formar lote']
	   #swagger.description = 'Exclui os lotes (códigos separados por vírgula, tudo ou nada): os pedidos ficam sem lote e saem as confirmações, os volumes e os endereços reservados. Lote fechado não é excluído. Exige 331.04.' */
	lote.delete(req, res);
});

module.exports = router;
