var express = require('express');
var router = express.Router();
var publica = require("../../controllers/compra/cotacao_publica");

/* Página do fornecedor na cotação de compra, SEM login (fora do verificarjwt). Só atende o front do SAX Web, com a
   chave compartilhada x-chave-front (LINK_PUBLICO_CHAVE_FRONT); limites por IP e por link. Todas as rotas são POST
   com o token do link no corpo JSON. Ver controllers/compra/cotacao_publica.js. */

router.use(publica.chaveFront, publica.limitePorIp);

router.post('/conferir', (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Página do fornecedor (sem login, só para o front com <code>x-chave-front</code>): 204 se o link <code>{ token }</code> vale, 404 genérico se não. Não registra acesso.` */
    publica.conferir(req, res);
});
router.post('/abrir', (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Página do fornecedor: empresa compradora, comprador, cotação, itens (sem custos nem outros fornecedores) e a resposta dele. Registra o acesso. 404 genérico para link inválido, revogado, vencido ou de cotação fechada.` */
    publica.abrir(req, res);
});
router.post('/rascunho', (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Página do fornecedor: rascunho automático <code>{ token, resposta }</code> (não vai para o mapa). 409 depois de enviada; 422 com os campos fora da faixa.` */
    publica.rascunho(req, res);
});
router.post('/enviar', (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Página do fornecedor: envia (ou corrige até o prazo) a proposta <code>{ token, resposta: { contato_nome, contato_telefone, contato_email, prazos_dias, condicao_pagamento, tipo_frete, valor_frete, validade_proposta, prazo_entrega_dias, observacao, itens: [{ item, disponivel, preco, desconto, perc_ipi, prazo_entrega_dias, marca, codigo_fornecedor, observacao }], servicos: [{ item, disponivel, preco, desconto, prazo_entrega_dias, observacao }] } }</code>. Copia para valor_cota, registra o log e avisa o comprador no sino. 422 com o que falta.` */
    publica.enviar(req, res);
});
router.post('/recusar', (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Página do fornecedor: recusa a cotação <code>{ token, motivo, contato_nome }</code>; avisa o comprador no sino.` */
    publica.recusar(req, res);
});
router.post('/anexo', (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Página do fornecedor: arquivo anexado a uma solicitação de serviço da cotação e marcado "enviar ao fornecedor" <code>{ token, anexo }</code> (chave opaca devolvida em <code>abrir</code>). Devolve { nome, tipo, conteudo (base64) }.` */
    publica.anexo(req, res);
});

router.post('/anexo_enviar', (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Página do fornecedor: envia uma foto ou ficha técnica <code>{ token, item, anexo: { nome, conteudo (base64) } }</code> para um item sem cadastro (chave opaca de <code>abrir</code>): JPG, PNG, WEBP, GIF ou PDF até 5 MB, 5 por item. Avisa o comprador no sino.` */
    publica.anexoEnviar(req, res);
});
router.post('/anexo_excluir', (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Página do fornecedor: apaga um arquivo que ele mesmo enviou <code>{ token, anexo }</code>.` */
    publica.anexoExcluir(req, res);
});

module.exports = router;
