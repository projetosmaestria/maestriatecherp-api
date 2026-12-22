var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var pedidos = require('../../controllers/mala_direta/pedidos');

/*
 * Mala direta de pedidos (SAX desktop: TForm_EtiqPedidos; permissão 322). As etiquetas saem por POST /etiquetas/gerar
 * com a origem PEDIDO. As rotas fixas vêm antes da listagem.
 */

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Pedidos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Setores liberados (local do produto) e o do colaborador. Exige a permissão 322.01.` */
    pedidos.opcoes(req, res);
});

/* GET itens de um pedido */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Pedidos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cabeçalho e itens de um pedido de empresa liberada, com o local no setor, as características e os volumes sugeridos. Em POST /etiquetas/gerar (origem PEDIDO) vai um registro com o <code>id</code> do pedido e, nos modelos por item, <code>itens: [{ seq, copias, volumes }]</code>.<br><br><b>Exemplo</b>: <code>GET /mala_direta/pedidos?pedido=4471</code>. Exige a permissão 322.01.` */
    /* #swagger.parameters['pedido'] = { in: 'query', type: 'string', description: 'Número do pedido.' } */
    /* #swagger.parameters['setor'] = { in: 'query', type: 'integer', description: 'Setor do local do produto (liberado; sem ele, o do colaborador).' } */
    pedidos.consultar(req, res);
});

module.exports = router;
