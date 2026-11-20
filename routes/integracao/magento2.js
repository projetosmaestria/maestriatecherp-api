const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const magento2 = require('../../controllers/integracao/magento2');
const pedidosM2 = require('../../controllers/integracao/magento2_pedidos');

/* Integração Magento 2 (Adobe Commerce / Magento Open Source): configuração por empresa e de-para dos métodos de
   pagamento. Permissão 1014 - Parâmetros das integrações (ou 315). Levantamento: docs/integracao_magento2/. */

router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração da integração Magento 2 da empresa (token e chaves OAuth nunca voltam: só possui_*), ambiente (chamadas liberadas, rotina agendada, chave de criptografia) e contagens. 1014.01 ou 315.01.' */
    magento2.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração: { ativo, processado_por (WEB|DESKTOP), url, autenticacao (BEARER|OAUTH), token, consumer_key, consumer_secret, access_token, token_secret (vazios mantêm os atuais), website_id, modo_estoque (MSI|LEGADO), fonte_estoque, tipo_recebimento_padrao_id, forma_pagamento_padrao_id }. 422 com a lista dos campos. 1014.03 ou 315.03.' */
    magento2.salvar(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa a conexão (GET store/websites, store/storeConfigs e inventory/sources) com o gravado da empresa e o digitado na tela: { empresa_id, url?, autenticacao?, token?, consumer_key?, consumer_secret?, access_token?, token_secret? }. Só consultas. 1014.06 ou 315.03.' */
    magento2.testar(req, res);
});
router.get('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'De-para dos métodos de pagamento da loja (payment.method) para tipo de recebimento e forma de pagamento, o tipo padrão e os métodos vistos nos pedidos sem de-para. 1014.01 ou 315.01.' */
    magento2.pagamentos(req, res);
});
router.put('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a lista inteira do de-para: { metodos: [{ metodo, descricao, tipo_recebimento_id, forma_pagamento_id? }], tipo_recebimento_padrao_id? }. Métodos fora da lista são removidos. 422 com a lista dos problemas. 1014.03 ou 315.03.' */
    magento2.salvarPagamentos(req, res);
});

// Pedidos importados da loja (etapa 2): acompanhamento e ações. Consultar 1014.01/315.01; sincronizar e reprocessar 433.69;
// descartar pendência 433.70. Visibilidade pelas empresas liberadas ao usuário.
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedidos lidos da loja: offset, limit, ordem, busca, situacao (P,I,E,G,C), com_pendencia=1, empresa, data_inicial, data_final (data do pedido na loja), avancado, somente_total=1. { total, data }. 1014.01 ou 315.01.' */
    pedidosM2.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos pedidos da loja.' */
    pedidosM2.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Lê de novo na loja e importa: { ids }. Tudo ou nada (409 se algum não pode). 433.69.' */
    pedidosM2.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Descarta a pendência: { ids }. Com erro/aguardando vira descartado (não entra no SAX); importado só perde o aviso. Tudo ou nada. 433.70.' */
    pedidosM2.descartar(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedido da loja: dados da importação, JSON resumido (itens, totais, pagamento, entrega), pendências e o pedido do SAX. 1014.01 ou 315.01.' */
    pedidosM2.detalhe(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Importa agora os pedidos alterados na loja desde a última leitura (e repete os com erro). 409 se desligada, processada pelo desktop ou já em andamento. 433.69.' */
    pedidosM2.sincronizar(req, res);
});
router.get('/empresa/:id/log', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Log das chamadas à loja: offset, limit, erros=1. 1014.01 ou 315.01.' */
    pedidosM2.log(req, res);
});

module.exports = router;
