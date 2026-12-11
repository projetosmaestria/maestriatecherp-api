var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tipo_pedido = require("../../controllers/vendas/tipo_pedido");

/* GET tipo_pedidos */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Lista os tipos de pedido (tipos_pedidos).<br><br>
		<b>Exemplo</b>: <code>GET /tipo_pedido?texto=venda&ativo=1&uso=vendas&limit=20</code>` */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Parte da descrição ou o código.', example: 'venda' } */
	/* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: '1 ativos, 0 inativos, vazio todos.', example: '1' } */
	/* #swagger.parameters['uso'] = { in: 'query', type: 'string', description: 'vendas ou compras: só os tipos aplicados ao módulo.', example: 'vendas' } */
	/* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /tipo_pedido/filtros.' } */
	/* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
	/* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'pedidos,compras_qtd' } */
	/* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
	tipo_pedido.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de tipos de pedido.` */
	tipo_pedido.filtros(req, res);
});

/* GET tipo_pedido */
router.get('/:id', verificarjwt, (req, res) => {
	tipo_pedido.read(req, res);
});

/* PUT tipo_pedido (codigo na URL; telas antigas enviam o codigo no corpo) */
router.put('/:id', verificarjwt, (req, res) => {
	tipo_pedido.update(req, res);
});

router.put('/', verificarjwt, (req, res) => {
	tipo_pedido.update(req, res);
});

/* POST tipo_pedido */
router.post('/', verificarjwt, (req, res) => {
	tipo_pedido.create(req, res);
});

/* DELETE tipo_pedido */
router.delete('/:id', verificarjwt, async (req, res) => {
	tipo_pedido.delete(req, res);
});

module.exports = router;
