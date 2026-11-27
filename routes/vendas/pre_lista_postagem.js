const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const plp = require('../../controllers/vendas/pre_lista_postagem');

/* Venda e Faturamento > Integração Correios > Pré-Lista de Postagem de Objetos (permissão 433.20). */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pré-lista de postagem']
	   #swagger.description = 'Situações (aberta, fechada nos Correios, XML recebido) e o período inicial (30 dias). Exige 433.20.' */
	plp.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pré-lista de postagem']
	   #swagger.description = 'Pré-listas (pre_lista_postagem_objetos) com a quantidade e o resumo das etiquetas. Filtros: texto (número da pré-lista, código de rastreio ou nota
	   série/número), de/ate (cadastro; sem nenhum, 30 dias), sem_periodo=S, fechamento_de/ate, retorno_de/ate, emissao_de/ate (nota), id_fechamento, situacoes (ABERTA,FECHADA,XML),
	   ordem, offset, limit (-1 = exportação). Só as sem etiqueta ou com etiqueta de empresa liberada. Exige 433.20.' */
	plp.index(req, res);
});
router.get('/disponiveis', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pré-lista de postagem']
	   #swagger.description = 'Etiquetas (codigo_rastreamento) sem pré-lista, de nota com embalagem dos Correios e transportadora da integração, com INTEGRACAO_CORREIOS = S, das empresas liberadas. Exige 433.20.' */
	plp.disponiveis(req, res);
});
router.post('/integracao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pré-lista de postagem']
	   #swagger.description = 'Retira etiquetas disponíveis da integração com os Correios (INTEGRACAO_CORREIOS = N): { etiquetas: [códigos de rastreamento] }. Exige 433.20.' */
	plp.retirarDaIntegracao(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pré-lista de postagem']
	   #swagger.description = 'A pré-lista com as etiquetas (código de rastreio, nota, emissão, destinatário, serviço e valor declarado). Exige 433.20.' */
	plp.detalhe(req, res);
});
router.get('/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pré-lista de postagem']
	   #swagger.description = 'XML do PLP devolvido pelos Correios (quando a pré-lista o recebeu). Exige 433.20.' */
	plp.xml(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pré-lista de postagem']
	   #swagger.description = 'Nova pré-lista: { etiquetas: [códigos de rastreamento disponíveis] } (ao menos uma). Exige 433.20.' */
	plp.novo(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pré-lista de postagem']
	   #swagger.description = 'Troca as etiquetas da pré-lista aberta (as dela ou disponíveis). A fechada nos Correios não é alterada. Exige 433.20.' */
	plp.alterar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pré-lista de postagem']
	   #swagger.description = 'Exclui a pré-lista aberta com os itens. Exige 433.20.' */
	plp.excluir(req, res);
});

module.exports = router;
