var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var orcamentos = require("../../controllers/compra/orcamento_compra");

/* Aprovação de orçamentos de compra (aplicativo). Contrato em docs/aprovacao_orcamentos_compra.md */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os orçamentos de compra (cad_comp) — padrão: em aberto (situacao=EA), os mais antigos primeiro. Filtros: <code>situacao</code>, <code>filial</code>, <code>texto</code> (fornecedor, comprador ou número), <code>offset</code>, <code>limit</code> (até 100). Exige 027.01 (Consultar). Devolve também <code>permissoes: { aprovar, reprovar }</code> do usuário.` */
    orcamentos.index(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Orçamento de compra com fornecedor, comprador, parcelas, observações e itens. Cada item traz a <code>ultima_compra</code> (nota fiscal de entrada mais recente do produto, com variação de preço e se o fornecedor é diferente), as <code>compras_anteriores</code> (as 5 anteriores à última) e o <code>giro</code> dos últimos 180 dias (compras, intervalo médio, ritmo, quantidade média, saídas do estoque e estoque atual). Exige 027.01.` */
    orcamentos.read(req, res);
});

router.post('/:id/aprovar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Aprova o orçamento em aberto como o SAX desktop: situação AI, data do pedido, data/hora e usuário da aprovação; acrescenta uma observação e grava o log. Exige 027.10 (Aprovar). 409 se não estiver mais em aberto.` */
    orcamentos.aprovar(req, res);
});

router.post('/:id/reprovar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Reprova o orçamento em aberto: corpo <code>{ "motivo": "..." }</code> (obrigatório, até 500 caracteres). Grava situação RE, data/hora e usuário, o motivo nas observações do orçamento e o log. Exige 027.07 (Reprovar).` */
    orcamentos.reprovar(req, res);
});

module.exports = router;
