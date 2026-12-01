var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var conferencia = require("../../controllers/compra/conferencia_recebimento");

/* Compras > Pedidos > Conferência do recebimento (separação do pedido de compra): aplicativo e SAX Web. Exige 028.09. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Pedidos de compra que podem ser conferidos (aprovado, aprovado em parte ou faturado em parte, com item aprovado ainda a receber), das empresas liberadas e dos fornecedores da lista do colaborador. Filtros: <code>texto</code> (número, fornecedor, pedido do fornecedor ou identificação interna), <code>empresa</code>, <code>conferencia</code> (N, P, I; vários por vírgula), <code>offset</code>, <code>limit</code> (até 100). Previsão de entrega mais próxima primeiro. Exige 028.09 (Separar produtos).` */
    conferencia.index(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Pedido para conferir: fornecedor, situação, setor (e os setores, se o usuário pode trocar: 028.10), sessão em andamento, parâmetros (conferência às cegas, acima do pedido, tipo e validade do lote) e os itens aprovados com saldo ou já conferidos: pedido, já recebido, disponível, conferido, lotes, fotos e <code>codigos</code> — cada código reconhecido pela leitura com a <code>quantidade</code> que soma na unidade do item (fator da embalagem ÷ fator do item). Exige 028.09.` */
    conferencia.show(req, res);
});

router.post('/:id/iniciar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Abre a conferência (sessão para mensurar leituras e ocorrências; a sessão aberta do mesmo usuário é reaproveitada) e marca o início no pedido. Corpo: <code>origem</code> (APLICATIVO ou SAX_WEB), <code>estacao</code>, <code>versao_app</code>. Devolve <code>sessao_id</code>. 409 se o pedido não estiver aprovado ou faturado em parte. Exige 028.09.` */
    conferencia.iniciar(req, res);
});

router.post('/:id/ocorrencias', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Registra leituras recusadas e outras ocorrências da conferência (até 500 por envio): <code>{ sessao_id, ocorrencias: [{ tipo, codigo_lido, produto, sequencia, quantidade_pedido, quantidade_conferida, fator, mensagem, data_hora }] }</code>. Tipos: NAO_ENCONTRADO, FORA_DO_PEDIDO, ACIMA_DO_VENDIDO (acima do pedido), LOTE_SERIE, PRODUTO_INATIVO, AVARIA, FALTA, OUTRO. Aparecem em Ocorrências da separação (1017) com o tipo de pedido "Compra". Exige 028.09.` */
    conferencia.ocorrencias(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava a conferência numa transação: <code>{ sessao_id, setor, itens: [{ sequencia, quantidade, lotes: [{ lote_serie_id | lote, serie, validade, fabricacao, quantidade }] }], encerrar, leituras }</code>. Itens não enviados ficam como estão. Grava pro_comp.QTDE_SEPARADA, os lotes (lote novo com o fornecedor do pedido; soma dos lotes = conferido), a situação N/P/I e o setor (trocar exige 028.10). Acima do saldo do item só com o parâmetro "Conferir acima da quantidade do pedido de compra". Com <code>encerrar</code>, fecha a sessão e registra FALTA dos itens abaixo do saldo. 422 com <code>problemas</code>. Devolve situação, <code>faltas</code>, <code>sobras</code>, lotes e avisos. Exige 028.09.` */
    conferencia.gravar(req, res);
});

router.post('/:id/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Fecha a sessão sem gravar a conferência (resultado "cancelada"): <code>{ sessao_id, leituras }</code>. Exige 028.09.` */
    conferencia.cancelar(req, res);
});

router.get('/:id/fotos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Fotos de avaria da conferência do pedido (ou do item, com <code>sequencia</code>), com a imagem em base64. Exige 028.09.` */
    conferencia.fotos(req, res);
});

router.post('/:id/fotos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Registra uma avaria: <code>{ sessao_id, sequencia, descricao, fotos: ["data:image/jpeg;base64,..."] }</code> (até 5 fotos de até 8 MB; descrição ou foto obrigatória). Grava as fotos e a ocorrência AVARIA. Exige 028.09.` */
    conferencia.enviarFotos(req, res);
});

router.delete('/:id/fotos/:foto', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma foto da conferência (a ocorrência registrada continua). Exige 028.09.` */
    conferencia.excluirFoto(req, res);
});

module.exports = router;
