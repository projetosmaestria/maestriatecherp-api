var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var lote_montagem = require("../../controllers/compra/lote_montagem");

/*
 * Compras e Estoque > Lotes de montagem (controllers/compra/lote_montagem.js). Permissões do item 063 - Lotes de
 * montagem (Venda e Faturamento > Montagem), conferidas no controller.
 */

router.get('/', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    // #swagger.description = 'texto, situacao (A | F | vazio = todos), automaticos (vazio = sem os lotes gerados por rotina, S = só eles, T = todos), setor, empresa, produto, responsavel, usuario, tipo_data (abertura | finalizacao), data_inicial, data_final, codigos (1,2,3), avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1. Permissão 063.01.'
    lote_montagem.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    lote_montagem.filtros(req, res);
});
router.get('/setores', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    // #swagger.description = 'Setores das empresas liberadas ao usuário, com o ativo e a empresa.'
    lote_montagem.setores(req, res);
});
router.get('/produtos', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    // #swagger.description = 'produtos (1,2,3), setor: dados dos produtos (unidade, lote/série, ativo) e a composição da engenharia; casas = DECIMAL_PROD_QTDE da empresa do setor. Permissão 063.02 ou 063.03.'
    lote_montagem.produtos(req, res);
});
router.get('/relacao', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    // #swagger.description = 'Relação dos produtos dos lotes, com os filtros da listagem. agrupar (lote | produto | cliente | pedido), composicao=1 (soma dos componentes com o estoque atual). Com produto, só as linhas dele. Até 20.000 linhas (422). Permissão 063.05.'
    lote_montagem.relacao(req, res);
});
router.get('/:id/relatorio', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    // #swagger.description = 'Ficha do lote: codigos=1,2 (até 20), custos=1 (com 063.09), estoque=1 (estoque atual dos componentes). Traz o cliente do pedido, os lotes/séries separados e os componentes somados. Permissão 063.05.'
    lote_montagem.relatorio(req, res);
});
router.get('/:id/resumo', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    lote_montagem.detalhe(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    lote_montagem.detalhe(req, res);
});

/* POST lote_montagem/:id/efetivar — finaliza o lote e movimenta o estoque (rotina única de estoque) */
router.post('/:id/efetivar', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    /* #swagger.description = `Finaliza o lote (063.07) e movimenta o estoque: entra o que falta produzir e saem os componentes. Faltando lote/série, responde 422 com lotes_necessarios. Em lote de "Criar Montagem", os itens do pedido de venda são trocados pelo produto montado na mesma gravação: se o total do pedido mudar ou o cálculo dos impostos tiver avisos, responde 422 com codigo confirmar_montagem e a lista confirmacoes; repita com as chaves em confirmacoes para gravar.` */
    lote_montagem.efetivar(req, res);
    /* #swagger.parameters['body'] = { in: 'body', description: 'lotes: lotes/séries informados. em_lote=true: finalização de vários lotes da listagem, que recusa (422) o lote de Criar Montagem por fazer.', schema: { em_lote: false } } */
});
router.post('/:id/reabrir', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    // #swagger.description = 'Reabre o lote finalizado (063.08), sem estornar o estoque.'
    lote_montagem.reabrir(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    lote_montagem.alterar(req, res);
});
router.post('/', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    lote_montagem.criar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
    // #swagger.tags = ['Lotes de montagem']
    // #swagger.description = 'Códigos separados por vírgula; tudo ou nada (409 com os bloqueados). Permissão 063.04.'
    lote_montagem.excluir(req, res);
});

module.exports = router;
