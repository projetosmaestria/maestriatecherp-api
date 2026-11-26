const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const impressao = require('../../controllers/vendas/impressao_pedido_lote');

/* Venda e Faturamento > Vendas > Impressão de pedidos em lote (Tfrm_impressaoPedidoLote do desktop; permissões 017.09 e 019.08). */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Impressão de pedidos em lote']
	   #swagger.description = `Orçamentos, pedidos, OS, contratos e devoluções para imprimir em lote, com os filtros do desktop: situacoes
	   (EA,RE,AI,AP,FP,FI,BM,CA; padrão AI,AP,FP), tipo (todos, pedidos, os, contratos, devolucoes), impresso (todos, S, N; padrão N), empresa
	   (código ou "nenhuma"), data (cadastro ou pedido) com de/ate (AAAA-MM-DD), lote, tipo_pedido, status, vendedor, canal, pronta_entrega=S,
	   destacados=S, com_contrato=S, texto, avancado, ordem, offset, limit, somente_total=1 e somente_codigos=1 (os códigos de todos os
	   filtrados, até o limite da impressão). Só o que o usuário pode imprimir (017.09 / 019.08, ver de outros vendedores 017.13 / 019.09,
	   empresas e setores liberados). Devolve total, total_geral e data.` */
	impressao.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Impressão de pedidos em lote']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (empresas liberadas, canais de integração do banco, situações, tipos, modelos de impressão e o limite por impressão).' */
	impressao.filtros(req, res);
});
router.post('/dados', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Impressão de pedidos em lote']
	   #swagger.description = `Dados dos relatórios do lote (o SAX Web monta o PDF): body { pedidos: [códigos], modelo: completo|grades|simplificado,
	   valores: true|false, marcar: true|false }. Devolve empresas, pedidos (cliente, vendedor, transportadora, pagamento, produtos com local e
	   grade, serviços e o agrupamento por grade) e totais. Com marcar (padrão), os pedidos ficam como impressos (cad_orca.IMPRESSO) com log.
	   Até 300 pedidos; 404 se algum não existe ou está fora do que o usuário pode imprimir.` */
	impressao.dados(req, res);
});
router.post('/html', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Impressão de pedidos em lote']
	   #swagger.description = `HTML da configuração de impressão de cada pedido (serviço do SAX desktop, como a impressão HTML do desktop):
	   body { pedidos: [códigos], configuracao: id da configuração, totais: true|false, marcar: true|false }. Devolve documentos [{ pedido, html }]
	   e falhas [{ pedido, motivo }]; só os impressos pelo SAX ficam marcados. 502 se o SAX não imprimiu nenhum.` */
	impressao.html(req, res);
});

module.exports = router;
