var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var req_ = require('../../controllers/compra/requisicoes');

/*
 * Compras e Estoque > Requisições (controllers/compra/requisicoes.js). Permissões do item 053 - Requisições e
 * Transferências (Venda e Faturamento > Estoque > Movimentação interna), conferidas no controller. Os endpoints de
 * criação e as consultas de apoio (setores, centros de custo, requerentes, produtos, minhas) servem também ao aplicativo.
 */

router.get('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = 'texto, situacao (A, R, E, C, X separados por vírgula; vazio = todas), destino (setor requisitante), origem (setor da baixa), requerente, centro_custo, pedido, data_inicial, data_final, codigos (1,2,3), avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1. Permissão 053.01.'
	req_.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	req_.filtros(req, res);
});
router.get('/minhas', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = 'Aplicativo (Minhas solicitações): requisições e transferências (campo tipo) em que o usuário é o requerente ou que ele incluiu, só leitura. tipo (Q, T ou vazio), situacao, texto, offset, limit (até 100). Permissão 053.01 ou 053.02.'
	req_.minhas(req, res);
});
router.get('/minhas/:codigo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	req_.minha(req, res);
});
router.get('/setores', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = 'Setores requisitantes: os das empresas liberadas ao usuário, com o ativo (ativo=S só os ativos). Permissão 053.01 ou 053.02.'
	req_.setores(req, res);
});
router.get('/setores_baixa', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = 'Setores ativos de onde o usuário pode baixar ao efetuar: os de Colaboradores > Setores (setores_vendedor); supervisor, todos. Permissão 053.01.'
	req_.setoresBaixa(req, res);
});
router.get('/centros_custo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	req_.centrosCusto(req, res);
});
router.get('/requerentes', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = 'Colaboradores ativos (texto, offset, limit), o usuário logado primeiro. Permissão 053.01 ou 053.02.'
	req_.requerentes(req, res);
});
router.get('/produtos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = 'setor, produtos (1,2,3): unidades, unidade sugerida (fator 1), lote, inativo e, com o setor, saldo, estoque real e reservado nele (unidade base). Permissão 053.01 ou 053.02.'
	req_.produtos(req, res);
});
router.get('/pedidos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	req_.pedidos(req, res);
});
router.get('/pedidos/:id/itens', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	req_.itensPedido(req, res);
});
router.get('/tipo/:codigo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	req_.tipo(req, res);
});
router.get('/:codigo/relatorio', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = 'codigos (até 50), valores = custo (053.08) | preco (053.09, tabela padrão) | vazio. Permissão 053.04.'
	req_.relatorio(req, res);
});
router.get('/:codigo/resumo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	req_.detalhe(req, res);
});
router.get('/:codigo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	req_.detalhe(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = '{ data_mov, requerente, destino (ou setor_requisitante), centro_custo, pedido, historico, itens: [{ produto, quantidade, unidade }], canal: &quot;APP&quot; (aplicativo; ou header x-origem: APP) }. Nasce em aberto. Permissão 053.02.'
	req_.criar(req, res);
});
router.put('/:codigo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = 'Mesmo corpo do POST; só em aberto ou aguardando entrada de saldo. Permissão 053.03.'
	req_.alterar(req, res);
});
router.post('/:codigo/efetuar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = '{ setor_baixa, itens: [{ produto, lotes: [{ lote_serie_id, quantidade }] }], confirmar_saldo }: saída do setor da baixa pela rotina única de estoque. Permissão 053.06 (053.07 para estoque insuficiente).'
	req_.efetuar(req, res);
});
router.post('/:codigo/aguardar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = 'Em aberto → Aguardando entrada de saldo. Permissão 053.05.'
	req_.aguardar(req, res);
});
router.post('/:codigo/reabrir', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = 'Aguardando entrada de saldo → Em aberto. Permissão 053.05.'
	req_.reabrir(req, res);
});
router.post('/:codigo/cancelar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	req_.cancelar(req, res);
});
router.post('/:codigo/estornar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	// #swagger.description = '{ motivo }: lançamentos inversos (entrada no setor da baixa, com os lotes). Permissão 053.05.'
	req_.estornar(req, res);
});
router.post('/:codigo/copiar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Requisições']
	req_.copiar(req, res);
});

module.exports = router;
