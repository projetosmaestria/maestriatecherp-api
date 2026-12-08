var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var caixa = require('../../controllers/financeiro/caixa_balcao');

/*
 * Financeiro > Resumo de caixa/balcão (155) e Movimento de caixa/balcão (156). Saldos sempre calculados na hora.
 * As rotas fixas vêm antes das que têm /:id.
 */

// ---------- Movimento de caixa (156) ----------
router.get('/meu', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Caixa aberto do usuário com saldos (156.03), seções e ações; sem caixa aberto, os caixas que ele pode abrir. Permissão 156.01.' */
	caixa.meu(req, res);
});
router.get('/caixas_disponiveis', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Contas do tipo caixa que o usuário pode abrir (ativas, sem sessão aberta; sem supervisor, só as de conta_vendedor). Permissão 156.01.' */
	caixa.caixasDisponiveis(req, res);
});
router.get('/fechados', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Caixas fechados que o usuário pode reabrir (os dele; supervisor: todos). Permissão 156.01.' */
	caixa.fechados(req, res);
});
router.post('/abrir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Abre o caixa: { caixa, data }. Permissão 156.01.' */
	caixa.abrir(req, res);
});

// ---------- Resumo de caixa (155) ----------
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Listagem das sessões de caixa com saldos calculados e totais por espécie dos filtros. Parâmetros: texto, situacao (A,F,E), tipo_data (abertura|fechamento|encerramento), data_inicial, data_final, filial, caixa, operador, avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1, sem_totais=1. Permissão 155.01 (155.05 para ver os caixas de outros operadores).' */
	caixa.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Catálogo do filtro avançado do Resumo de caixa (campos, operadores, opções e filtros prontos).' */
	caixa.filtros(req, res);
});
router.get('/opcoes_transferencia', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Contas para transferir/encerrar, caixas abertos (destino) e o plano financeiro padrão (parâmetro TRANSFERENCIAS).' */
	caixa.opcoesTransferencia(req, res);
});
router.get('/relatorios/saldos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Dados do relatório de saldo dos caixas (mesmos filtros da listagem, sem paginação). Permissão 155.01.' */
	caixa.relatorioSaldos(req, res);
});
router.get('/relatorios/tipo_recebimento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Dados do relatório de caixas por tipo de recebimento (mesmos filtros da listagem). Permissão 155.01.' */
	caixa.relatorioTipoRecebimento(req, res);
});
router.get('/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Prévia da sessão de caixa (painel lateral): saldos, contagens, encerramento e ações possíveis.' */
	caixa.resumo(req, res);
});
router.get('/:id/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Dados dos relatórios detalhado, simplificado e do recibo de resumo (80 colunas) de uma sessão. Permissão 155.01, ou 156.02 no próprio caixa.' */
	caixa.relatorio(req, res);
});
router.get('/:id/cartoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Comprovante de cartões do caixa: operações recebidas com cartão (parcelas juntadas pelo NSU e autorização), com valor, NSU, autorização e títulos, agrupadas por cartão de cada conta, com totais. Permissão 155.01, ou 156.02 no próprio caixa.' */
	caixa.cartoes(req, res);
});
router.post('/:id/transferencias', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Transferência: { tipo: conta_para_caixa | caixa_para_conta | caixa_para_caixa, conta, destino, valor, plano, centro, data, historico }. Permissão 155.02.' */
	caixa.transferir(req, res);
});
router.post('/:id/encerrar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Encerra um caixa fechado, transferindo o dinheiro para a conta: { conta, plano, centro, data, historico }. Permissão 155.02.' */
	caixa.encerrar(req, res);
});
router.post('/:id/estornar_encerramento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Estorna o encerramento (o caixa volta a fechado e o dinheiro sai da conta): { data }. Permissão 155.03.' */
	caixa.estornarEncerramento(req, res);
});
router.post('/:id/fechar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Fecha o caixa aberto (grava os saldos). Permissão 156.01.' */
	caixa.fechar(req, res);
});
router.post('/:id/reabrir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Reabre um caixa fechado (o mesmo operador; supervisor: qualquer um). Permissão 156.01.' */
	caixa.reabrir(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Sessão com saldos e as seções: recebimentos, pagamentos, lançamentos, cheques recebidos e emitidos, cartões e faturamentos.' */
	caixa.read(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Exclui sessões (códigos separados por vírgula) sem nenhum vínculo; com vínculo responde 409 e nada é excluído. Permissão 155.04.' */
	caixa.excluir(req, res);
});

module.exports = router;
