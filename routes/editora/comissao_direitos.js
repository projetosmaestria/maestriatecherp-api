const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const c = require('../../controllers/editora/comissao_direitos');

/* Editora > Direitos autorais > Comissão (permissão 476). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Comissões das empresas liberadas, com os totais do filtro. Filtros: texto, avancado, data_inicio e data_fim (vencimento), lote, empresa, autor, situacao (ABERTA, A_PAGAR ou PAGA), colunas, ordem, offset, limit, somente_total=1. Exige 476.01.' */
	c.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos. Exige 476.01.' */
	c.filtros(req, res);
});
router.get('/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Calcula as comissões sem gravar: empresa, inicio e fim (vencimento das parcelas), recebidos (S = só recebidas), autor, produto, projeto, atividade. Exige 476.02.' */
	c.previa(req, res);
});
router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Comissões do filtro da listagem; detalhes=S traz os itens apurados de cada uma. Exige 476.05.' */
	c.relatorio(req, res);
});
router.get('/lote/:lote', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Lote com os dados do pagamento. Exige 476.01.' */
	c.lote(req, res);
});
router.post('/lote/:lote/finalizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Finaliza o lote e gera um título a pagar por comissão. Recusa (409) o lote já finalizado. Exige 476.06.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { vencimento: '2027-01-10', competencia: '01/2027', plano: 1, tipo_pagamento: 1, centro_custo: 1, lancamento: '2026-12-22' } } */
	c.finalizar(req, res);
});
router.post('/lote/:lote/estornar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Exclui os títulos a pagar em aberto e reabre o lote. Recusa (409) com título pago ou agrupado. Exige 476.04.' */
	c.estornar(req, res);
});
router.delete('/lote/:lote', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Exclui o lote não finalizado; os itens voltam a ficar sem comissão. Exige 476.04.' */
	c.excluirLote(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Comissão com os itens apurados e as despesas do projeto. Exige 476.01.' */
	c.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Grava um lote com as comissões calculadas. total: valor conferido na prévia (409 se mudou). Exige 476.02.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, inicio: '2026-11-01', fim: '2026-11-30', recebidos: 'S', vencimento: '2027-01-10', competencia: '01/2027', plano: 1, tipo_pagamento: 1, centro_custo: 1, total: 150.5 } } */
	c.create(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Comissão de direitos autorais']
	   #swagger.description = 'Exclui a comissão de um lote não finalizado. Exige 476.04.' */
	c.delete(req, res);
});

module.exports = router;
