const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const darf = require('../../controllers/fiscal/darf_cbs');

/*
 * DARF da CBS (Apuração Assistida da Receita): saldo do período como contribuinte (PCONT, tela Débitos de CBS, 1060.05)
 * e notas do fornecedor como adquirente (RAD, tela Créditos de CBS/IBS, 1052.07). A credencial é a dos créditos (1052.06).
 */

router.get('/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - DARF da CBS']
	   #swagger.description = 'Antes de pedir o DARF do saldo do período { base (raiz do CNPJ), periodo (MM/AAAA ou AAAA-MM), filial? }: saldo devedor, apurado e extinto segundo a última busca dos débitos, documentos pendentes de conferência no mês, DARF do período ainda valendo, ambiente da credencial, se o usuário tem todas as empresas da raiz liberadas e se o título pode ser criado (parâmetros da empresa). Exige 1060.05.' */
	darf.previaPeriodo(req, res);
});
router.post('/previa_notas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - DARF da CBS']
	   #swagger.description = 'Antes de pedir o DARF das notas do fornecedor { ids (documentos da tela Créditos de CBS/IBS), filial? }: CBS a apropriar de cada nota, DARF ainda valendo com a nota, títulos abertos da nota (para o abatimento), mínimo de R$ 10,00 e máximo de 99 notas. Exige 1052.07.' */
	darf.previaNotas(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - DARF da CBS']
	   #swagger.description = 'DARFs pedidos { tipo (CONTRIBUINTE ou ADQUIRENTE), periodo, chave, situacao (SOLICITADO, GERADO, ERRO, SUBSTITUIDO, VENCIDO, PAGO ou ABERTOS), limit, offset }, com a linha digitável, o PIX e o título a pagar. Mostra só os tipos que o usuário consulta (1060.01 e 1052.01).' */
	darf.index(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - DARF da CBS']
	   #swagger.description = 'Pede o DARF à Receita (não gasta a cota do dia) { tipo, base e periodo (CONTRIBUINTE) ou ids (ADQUIRENTE), opcao (PAGAMENTO_TOTAL ou PAGAMENTO_PARCIAL), valor (parcial do período) ou valores { id: valor } (parcial das notas), conferido (obrigatório com pendências no período), abater (notas: abater nos títulos do fornecedor), criar_titulo, filial, substituir_id e motivo ("Gerar de novo") }. 409 com abertos quando já há DARF valendo; 422 com a lista dos problemas. Sem a Apuração assistida da CBS contratada para a raiz, 403 com licenca: false (503 com licenca_indisponivel quando a Xkey não respondeu). Exige 1060.05 ou 1052.07.' */
	darf.create(req, res);
});
router.get('/:id/pdf', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - DARF da CBS']
	   #swagger.description = 'PDF do DARF guardado no SAX ao gerar. Exige 1060.01 ou 1052.01, conforme o tipo.' */
	darf.pdf(req, res);
});
router.post('/:id/verificar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - DARF da CBS']
	   #swagger.description = 'Confere o pedido na Receita e, pronto, guarda o DARF, o PDF, cria o título a pagar e faz o abatimento. Devolve { situacao, mensagem, darf }. Exige 1060.01 ou 1052.01.' */
	darf.verificar(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - DARF da CBS']
	   #swagger.description = 'Um DARF com as notas e o abatimento. Exige 1060.01 ou 1052.01, conforme o tipo.' */
	darf.read(req, res);
});

module.exports = router;
