const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const plug4market = require('../../controllers/integracao/plug4market');
const pedidosP4m = require('../../controllers/integracao/plug4market_pedidos');
const filaP4m = require('../../controllers/integracao/plug4market_fila');

/* Xkey Marketplace (hub Plug4Market): configuração por empresa, teste de conexão, log e canais de venda (489).
   Permissões: 1014 - Parâmetros das integrações (.01 consultar, .03 alterar, .06 testar) e 489 - Canais de venda.
   Levantamento: docs/xkey_marketplace/README.md. */

router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração da Xkey Marketplace da empresa: conexão (senha e tokens nunca voltam: possui_senha e a situação do token), quem processa (DESKTOP|WEB), catálogo, estoque, pedidos, vendedores por canal, canais usados, faturamento por canal, fotos, ambiente (chamadas liberadas, rotina agendada, chave de criptografia) e contagens. 1014.01.' */
    plug4market.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração: { ativo, processado_por (DESKTOP|WEB), url, usuario, senha (vazia mantém a atual), fotos_origem (URL|FTP), integracao_automatica; catálogo: sku_produto (CODIGO|IDENTIFICACAO_1|IDENTIFICACAO_2), campo_descricao_produto, tabela_preco_produto_id, integrar_preco, caracteristica_largura_id, caracteristica_altura_id, caracteristica_comprimento_id, fator_peso; estoque: integrar_estoque, sincronizar_estoque (ESTOQUE_REAL|ESTOQUE_ATUAL|ESTOQUE_CUSTOMIZADO), formula_parcelas [chaves], setores_estoque [códigos], setor_estoque_pedido_id, integra_estoque_sincronizar_ped; pedidos: sincronizar_pedidos, sincronizar_orcamentos, sincronizar_pedidos_orcamentos (ORCAMENTO|PEDIDO), sincronizar_pedidos_integrados, sincronizar_cancelados, data_integracao_cancelados, sincronizar_fulfillment, aviso_faturamento_fulfillment, tabela_preco_pedido_id, tipo_recebimento_pedido_id, forma_pagamento_pedido_id, modalidade_frete_pedido, status_pedido_id, status_pedido_fulfillment_id, endereco_pedido, vendedor_padrao_id, transportador_padrao_id e as opções S/N; vendedores [{ canal, vendedor_id, tipo_recebimento_id, forma_pagamento_id }], canais [ids], faturamento [{ canal_id, empresa_id, transacao_id, serie_id, plano_financeiro_id, faturar (FATURAR|FATURAR_TRANSMITIR|FATURAR_RECEBER), fulfillment (S|N), buscar_cnpj (S|N: só quando a empresa é a do CNPJ emitente da nota do marketplace) }] (listas trocadas inteiras) }. 422 com a lista dos campos. 1014.03.' */
    plug4market.salvar(req, res);
});
router.get('/empresa/:id/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Listas da tela: empresas liberadas, setores, tabelas de preços, tipos de recebimento, formas de pagamento, status, características, canais de venda, transações e séries das empresas liberadas, planos financeiros e parcelas da fórmula do estoque. 1014.01.' */
    plug4market.opcoes(req, res);
});
router.get('/empresa/:id/log', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Log das chamadas à Xkey Marketplace: offset, limit, erros=1. 1014.01.' */
    plug4market.log(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa a conexão (login, token da loja pelo CNPJ da empresa e GET /orders) com o gravado da empresa e o digitado na tela: { empresa_id, url?, usuario?, senha? }. Só consultas; com dados digitados ou com o desktop processando, não grava o token. 1014.06.' */
    plug4market.testar(req, res);
});
router.get('/canais', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Cadastro de canais de venda da Xkey Marketplace (canais_vendas_plug4market). 489.01 ou 1014.01.' */
    plug4market.canais(req, res);
});
router.post('/canais', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Novo canal: { canal_venda_id, descricao, ativo, tipo_listagem (NENHUM|CLASSICO|PREMIUM), tabela_preco_id, importar_valor_frete }. 422 com a lista. 489.02.' */
    plug4market.criarCanal(req, res);
});
router.put('/canais/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Altera o canal. 422 com a lista. 489.03.' */
    plug4market.alterarCanal(req, res);
});
router.delete('/canais/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui o canal. 409 com os usos (integrações, faturamento, anúncios, pedidos): inative em vez de excluir. 489.04.' */
    plug4market.excluirCanal(req, res);
});

// Etapa 4: pedidos lidos do marketplace (433.75 sincronizar/reprocessar, 433.76 descartar)
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedidos lidos da Xkey Marketplace (pedido_plug4market), das empresas liberadas: busca, situacao (P,I,E,G,C), com_pendencia=1, empresa, canal, data_inicial, data_final, avancado (filtro avançado), ordem, offset, limit, somente_total=1. 1014.01.' */
    pedidosP4m.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos pedidos da Xkey Marketplace (campos, opções e filtros prontos).' */
    pedidosP4m.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Lê de novo no marketplace e importa os pedidos escolhidos: { ids } (com erro, aguardando, descartados ou com pendência); o pedido com o faturamento pendente é faturado de novo pelo Faturamento por canal (resultado faturado). Tudo ou nada: 409 listando os que não podem. 433.75.' */
    pedidosP4m.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Descarta a pendência dos pedidos escolhidos: { ids }; pedido com erro descartado não entra no SAX. Tudo ou nada (409). 433.76.' */
    pedidosP4m.descartar(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Detalhe do pedido lido: resumo (itens, totais, entrega, canal), pendências e o pedido do SAX. 404 se de empresa não liberada. 1014.01.' */
    pedidosP4m.detalhe(req, res);
});
router.post('/empresa/:id/pedidos/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Importa agora os pedidos da empresa (criados, aprovados, já faturados no marketplace — fulfillment — e cancelados, conforme a configuração), fatura os aprovados pelo Faturamento por canal e devolve o relatório (importados, aprovados, faturados, já importados antes, repetidos, com erro). 409 se desligada, processada pelo desktop ou já em andamento. 433.75.' */
    pedidosP4m.sincronizar(req, res);
});

// Etapa 3: fila de envio pela web (433.74 enviar, 433.76 excluir)
router.get('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Fila de envio (pendencias_integracao, API PLUG4MARKET) da empresa: situacao (aguardando, com_erro, esgotada, catalogo), objeto, busca, offset, limit. 1014.01.' */
    filaP4m.listar(req, res);
});
router.post('/empresa/:id/fila/reenviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora as pendências escolhidas { ids }, mesmo as que esgotaram as tentativas. 409 com pendência do catálogo (ainda do desktop) ou com a empresa processada pelo desktop. 433.74.' */
    filaP4m.reenviar(req, res);
});
router.post('/empresa/:id/fila/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Procura confirmações, notas autorizadas, rastreios e entregas ainda não avisados e envia a fila da empresa. 433.74.' */
    filaP4m.enviar(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Sincronizar agora: a mesma rodada da rotina — importa os pedidos (só com a 433.75) antes de enviar o estoque, varre o retorno e envia a fila. 433.74.' */
    filaP4m.sincronizar(req, res);
});
router.delete('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui as pendências escolhidas: { ids }, tudo ou nada. Confirmação, nota, rastreio e entrega excluídos ficam marcados como avisados (não voltam à fila). 433.76.' */
    filaP4m.excluir(req, res);
});

module.exports = router;
