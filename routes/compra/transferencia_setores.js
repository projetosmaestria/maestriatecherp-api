var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var transf = require('../../controllers/compra/transferencia_setores');

/*
 * Compras e Estoque > Transferências entre setores (controllers/compra/transferencia_setores.js). Permissões do item
 * 053 - Requisições e Transferências (Venda e Faturamento > Estoque > Movimentação interna), conferidas no controller.
 */

router.get('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = 'texto, situacao (A, E, C, X separados por vírgula; vazio = todas), origem, destino, requerente, producao, data_inicial, data_final, codigos (1,2,3), avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1. Permissão 053.01.'
	transf.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	transf.filtros(req, res);
});
router.get('/setores', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = 'Setores das empresas liberadas ao usuário, com o ativo. Permissão 053.01.'
	transf.setores(req, res);
});
router.get('/centros_custo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	transf.centrosCusto(req, res);
});
router.get('/produtos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = 'origem, produtos (1,2,3), transferencia: unidades, unidade sugerida (fator 1), saldo, estoque real e reservado em orçamentos na origem (unidade base), lote, inativo. Permissão 053.01.'
	transf.produtos(req, res);
});
router.get('/ops', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	transf.ops(req, res);
});
router.get('/ops/:id/itens', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = 'Produtos do empenho da OP com o disponível (empenho − transferências em aberto e efetuadas da OP, fora a transferencia informada). origem para o saldo.'
	transf.itensOp(req, res);
});
router.get('/pedidos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	transf.pedidos(req, res);
});
router.get('/pedidos/:id/itens', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = 'Produtos do pedido (pro_orca) com os lotes separados (lotes_series_orca). origem para o saldo.'
	transf.itensPedido(req, res);
});
router.get('/:codigo/relatorio', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = 'valores = custo (053.08) | preco (053.09, tabela padrão) | vazio. Permissão 053.04.'
	transf.relatorio(req, res);
});
router.get('/:codigo/resumo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	transf.detalhe(req, res);
});
router.get('/:codigo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	transf.detalhe(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = '{ data_mov, requerente, centro_custo, origem, destino, pedido, producao, historico, itens: [{ produto, quantidade, unidade, ordem_producao, lotes }], confirmar_saldo, canal }. Nasce em aberto. Aplicativo (canal: &quot;APP&quot; no corpo ou header x-origem: APP): data de hoje, sem pedido e sem lotes, saldo só como aviso. Permissão 053.02.'
	transf.criar(req, res);
});
router.put('/:codigo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = 'Mesmo corpo do POST; só em aberto. Permissão 053.03.'
	transf.alterar(req, res);
});
router.post('/bipar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = '{ codigo, confirmar_saldo }: bip do código de barras da requisição impressa (número da transferência). Efetua como o /:codigo/efetuar e grava quem recebeu (o usuário logado) em RECEBEDOR_ID e a data e hora em DATA_TRANSFERENCIA. 404 não encontrada/empresa não liberada, 409 já efetuada/cancelada/estornada, 422 código inválido ou empresa sem o script script_movinterno_datas_recebedor.sql. Permissões 053.06 e 053.11 (053.07 para estoque insuficiente).'
	transf.bipar(req, res);
});
router.post('/:codigo/efetuar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = '{ confirmar_saldo }: saída na origem e entrada no destino pela rotina única de estoque. Permissões 053.06 e 053.11 (053.07 para estoque insuficiente).'
	transf.efetuar(req, res);
});
router.post('/:codigo/cancelar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	transf.cancelar(req, res);
});
router.post('/:codigo/estornar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = '{ motivo }: lançamentos inversos (entrada na origem, saída no destino). Permissão 053.05.'
	transf.estornar(req, res);
});
router.post('/:codigo/reimprimir', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	// #swagger.description = 'Reimprimir a requisição: DATA_IMPRESSAO volta a nula e o serviço de impressão (imprimir_requisicao.exe) a imprime de novo, gravando a nova data. Permissão 053.04. 404 não encontrada/empresa não liberada, 409 cancelada/estornada, 422 empresa sem o script script_movinterno_datas_recebedor.sql ou requisição sem DATA_REQUISICAO. Se já aguardava a impressão, responde 200 com reimpressao: false.'
	transf.reimprimir(req, res);
});
router.post('/:codigo/copiar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Transferências entre setores']
	transf.copiar(req, res);
});

module.exports = router;
