const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const planilha = require('../../controllers/vendas/planilha_servicos');

/* Venda e Faturamento > Utilitários > Importação Planilha de Serviços (019.04; lote: 331.02). */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Empresas liberadas, situações (N aberta, P pedidos gerados, L em lote, F faturada), colunas da planilha e se pode formar lote (331.02). Exige 019.04.' */
	planilha.opcoes(req, res);
});
router.get('/tipos_recebimento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Tipos de recebimento (financeiro.tip_rece) da empresa liberada. Exige 019.04.' */
	planilha.tiposRecebimento(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Planilhas importadas das empresas liberadas: texto (código, arquivo, contrato, nova filial, tipo de recebimento ou cliente), situacao (N|P|L|F), offset, limit. Exige 019.04.' */
	planilha.index(req, res);
});
router.post('/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Confere as linhas da planilha ({ linhas: [[A..J]], numeros }) sem gravar: pedido já importado, serviço, cliente, centro de custo, projeto e IBGE da cidade. Exige 019.04.' */
	planilha.previa(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Importa a planilha: empresa, cliente, tipo_recebimento, vencimento, arquivo, contrato, nova_filial, linhas e numeros. Com alguma linha com erro, nada é gravado. Exige 019.04.' */
	planilha.incluir(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Planilha com os itens, os pedidos gerados (totais, ISS, INSS, lote, NFS-e) e o que impede cada ação. Exige 019.04.' */
	planilha.detalhe(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Altera empresa, cliente, tipo de recebimento e vencimento da planilha sem pedidos gerados. Exige 019.04.' */
	planilha.alterar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Exclui a planilha e os pedidos gerados, se nenhum estiver em lote, faturado ou com NFS-e válida. Exige 019.04.' */
	planilha.excluir(req, res);
});
router.post('/:id/pedidos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Gera um pedido (ordem de serviço aprovada) por número de pedido da planilha, com ISS pela regra de ISSQN, INSS dos parâmetros e uma parcela. Exige 019.04.' */
	planilha.gerar(req, res);
});
router.post('/:id/recalcular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Recalcula os tributos dos pedidos da planilha (nenhum pode estar faturado). Exige 019.04.' */
	planilha.recalcular(req, res);
});
router.post('/:id/lote', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Planilha de Serviços']
	   #swagger.description = 'Forma o lote de faturamento (lotes_ped fechado) com os pedidos aprovados fora de lote. Exige 019.04 e 331.02.' */
	planilha.lote(req, res);
});

module.exports = router;
