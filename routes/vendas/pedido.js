var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var pedido = require("../../controllers/vendas/pedido");

/* GET pedidos */
router.get('/', verificarjwt, (req, res) => {
	pedido.index(req, res);
});

/* GET pedidos */
router.get('/controlePedidos', verificarjwt, (req, res) => {
	pedido.controlePedidos(req, res);
});

/* GET dashboard pedidos */
router.get('/dashboard', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Resumo dos pedidos do Dashboard de vendedores: quantidade, valor, itens vendidos e positivação, no total e por vendedor.<br><br>Mesmas travas do Dashboard de vendedores: 721.01 (ou 393.06) para acessar; sem 017.83, 017.13 ou 001.18 só o próprio vendedor; sem 017.83 só o departamento do usuário; só as empresas liberadas.` */
	/* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Código do vendedor ou lista separada por vírgula; -1 não traz nenhum.', example: '12,34' } */
	/* #swagger.parameters['filial'] = { in: 'query', type: 'string', description: 'Código da empresa ou lista separada por vírgula.', example: '1' } */
	/* #swagger.parameters['mes'] = { in: 'query', type: 'integer', description: 'Mês do cadastro do pedido (com ano).', example: 12 } */
	/* #swagger.parameters['ano'] = { in: 'query', type: 'integer', description: 'Ano do cadastro do pedido (com mes).', example: 2026 } */
	/* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Usada sem mes e ano.', example: '2026-12-01' } */
	/* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Usada sem mes e ano.', example: '2026-12-31' } */
	/* #swagger.responses[403] = { description: 'Sem permissão ou empresa não liberada' } */
	pedido.dashboard(req, res);
});

/* GET produtosCliente  */
router.get('/produtoscliente', verificarjwt, (req, res) => {
	pedido.produtosCliente(req, res);
});

/* GET servicosCliente  */
router.get('/servicoscliente', verificarjwt, (req, res) => {
	pedido.servicosCliente(req, res);
});

/* GET produtosRede  */
router.get('/produtosrede', verificarjwt, (req, res) => {
	pedido.produtosRede(req, res);
});

/* POST Envio de email */
router.post('/enviar_email', verificarjwt, (req, res) => {
	pedido.enviar_email(req, res);
});

/* GET nota fiscal  */
router.get('/nota/:id', (req, res) => {
	pedido.nota(req, res);
});

router.get('/foto/:url', (req, res) => {
	pedido.foto(req, res);
});

router.get('/view/:id', (req, res) => {
	pedido.view(req, res);
});

/* POST encontrar pedido  */
router.post('/find', (req, res) => {
	pedido.find(req, res);
});

/* POST pedido/imposto */
router.post('/imposto', verificarjwt, (req, res) => {
	pedido.imposto(req, res);
});

/* GET pedido */
router.get('/:id', verificarjwt, (req, res) => {
	pedido.read(req, res);
});

/* Gravação: POST/PUT /pedido saíram em 04/12/2026; orçamento, pedido e OS gravam só por /pedidos_venda (gravação única, com
   vendedores e comissão do pedido). */

/* DELETE pedido: mesma exclusão de /pedidos_venda (permissão, só orçamento/OS em aberto ou reprovado, itens,
   parcelas e demais partes juntos numa transação e auditoria). A exclusão antiga apagava só o cabeçalho. */
router.delete('/:id', verificarjwt, async (req, res) => {
	req.params.ids = req.params.id;
	require('../../controllers/vendas/pedido_venda').excluir(req, res);
});

/* GET pedido/imprimir/configuracao */
router.get('/imprimir/configuracao', verificarjwt, (req, res) => {
	pedido.configuracao_impressao(req, res);
});

/* GET pedido/imprimir */
router.get('/imprimir/:id/:config', verificarjwt, (req, res) => {
	pedido.imprimir(req, res);
});


module.exports = router;
