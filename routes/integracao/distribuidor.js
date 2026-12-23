const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const distribuidor = require('../../controllers/integracao/distribuidor');
const pedidos = require('../../controllers/integracao/distribuidor_pedidos');
const fila = require('../../controllers/integracao/distribuidor_fila');

/* Integração API Distribuidor: configuração por empresa, formas de pagamento, pedidos lidos, fila de envio e vínculo dos
   produtos. Configuração: 1014 - Parâmetros das integrações (ou 315); ações: 1069 - API Distribuidor. Levantamento:
   docs/integracao_distribuidor/. */

router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração da integração API Distribuidor da empresa (senha, identificador e token nunca voltam: só possui_senha e possui_identificador), setores do estoque, ambiente (chamadas liberadas, rotina agendada, chave de criptografia) e contagens. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    distribuidor.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração (campo ausente fica como está): { ativo (S/N), processado_por (WEB|DESKTOP), url, usuario, senha e identificador (vazios mantêm os atuais), situacao_pedido (ORCAMENTO|PEDIDO), sku_produto (CODIGO|IDENTIFICACAO_1|IDENTIFICACAO_2), produto_comissao_id, vendedor_padrao_id, setor_pedido_id, tipo_recebimento_padrao_id, forma_pagamento_padrao_id, status_cancelados (códigos separados por vírgula), enviar_produtos (S/N), tabela_preco_produto_id, calculo_estoque (ESTOQUE_ATUAL|ESTOQUE_REAL), setores_estoque [códigos] }. Ativa e processada pela WEB exige vendedor, setor e tipo de recebimento padrão; com o envio de produtos, também a tabela de preços e os setores. 422 com a lista dos campos. 1014.03 ou 315.03.' */
    distribuidor.salvar(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa o acesso (pede um token e lê os pedidos de hoje) com o gravado da empresa e o digitado na tela: { empresa_id, url?, usuario?, senha?, identificador? }. Devolve { ok, etapa, motivo, pedidos, formas, status }. Só consultas. 1014.06 ou 315.03.' */
    distribuidor.testar(req, res);
});
router.get('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Ligação da forma de pagamento do distribuidor (código) com a forma e o tipo de recebimento do SAX, e as formas vistas nos pedidos sem ligação (forma_sax: a forma do SAX com o mesmo código, que vale enquanto não houver ligação). 1014.01 ou 315.01.' */
    distribuidor.pagamentos(req, res);
});
router.put('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a lista inteira: { formas: [{ forma (código no distribuidor), descricao, forma_pagamento_id, tipo_recebimento_id? }] }. Formas fora da lista são removidas. 422 com a lista dos problemas. 1014.03 ou 315.03.' */
    distribuidor.salvarPagamentos(req, res);
});
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedidos lidos do distribuidor: offset, limit, ordem, busca (número, cliente, documento, integrador, aviso ou pedido do SAX), situacao (P,I,E,G), com_pendencia=1 (com aviso, erro ou alterado no distribuidor), empresa, data_inicial, data_final, avancado, somente_total=1. { total, data: [{ id, empresa, numero, data_pedido, cliente_nome, cliente_documento, integrador_nome, vendedor_email, forma_pagamento, valor_total, status, cancelado, alterado, situacao, pendencia, tentativas, pedido_id, pedido_situacao, pedido_total, pode_reprocessar, pode_atualizar, pode_descartar }] }. 1069.01.' */
    pedidos.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos pedidos do distribuidor.' */
    pedidos.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Tenta importar de novo com o conteúdo já lido do distribuidor: { ids }. Tudo ou nada (409 se algum já está no SAX ou foi cancelado no distribuidor). 1069.02.' */
    pedidos.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Descarta a pendência: { ids }. Com erro ou aguardando vira descartado (não entra no SAX); importado só perde o aviso, inclusive o de alterado no distribuidor. Tudo ou nada. 1069.04.' */
    pedidos.descartar(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedido do distribuidor: dados da importação, resumo (itens, totais, integrador, vendedor, entrega), avisos, o pedido do SAX, o projeto e alterado_no_sax (true = o pedido foi mudado no SAX depois da importação). 1069.01.' */
    pedidos.detalhe(req, res);
});
router.post('/pedidos/:id/atualizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Regrava o orçamento em aberto com o último conteúdo lido do distribuidor (cliente, vendedor, itens, frete, desconto, forma, parcelas, projeto, observações e entrega). O que foi mudado no SAX nesses campos se perde. 409 se o pedido não está em orçamento aberto, tem serviço ou item separado. { message, pedido_id, pendencia }. 1069.02.' */
    pedidos.atualizar(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Importa agora os pedidos (hoje e os três dias anteriores, ou desde a última leitura, até 30 dias). Os que já entraram nunca são regravados. { lidos, importados, alterados, com_pendencia, com_erro, sem_mudanca, ignorados, mensagens }. 409 se desligada ou processada pelo desktop. 1069.02.' */
    pedidos.sincronizar(req, res);
});
router.get('/empresa/:id/log', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Log das chamadas ao distribuidor: offset, limit, erros=1. 1069.01, 1014.01 ou 315.01.' */
    pedidos.log(req, res);
});
router.get('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Produtos na fila de envio da empresa: situacao (aguardando, com_erro, esgotada, nao_enviado; várias por vírgula), busca, offset, limit. { total, contagem, data: [{ id, objeto, objeto_nome, id_objeto, produto_id, descricao, resultado, tentativas, situacao, situacao_nome, data_cadastro, data_integracao, pode_reenviar }] }. 1069.01, 1014.01 ou 315.01.' */
    fila.listar(req, res);
});
router.post('/empresa/:id/fila/reenviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora as pendências escolhidas, mesmo as que esgotaram as tentativas: { ids }. Tudo ou nada: 404 se alguma não existe mais, 409 se a empresa for processada pelo desktop. { message, processadas, enviadas, erros, itens }. 1069.03.' */
    fila.reenviar(req, res);
});
router.post('/empresa/:id/fila/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora a fila da empresa. { message, processadas, enviadas, erros, itens }. 409 se desligada ou processada pelo desktop. 1069.03.' */
    fila.enviar(req, res);
});
router.post('/empresa/:id/fila/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Põe na fila todos os produtos com vínculo na empresa. { message, produtos }. 409 com o envio de produtos desligado. 1069.03.' */
    fila.conferir(req, res);
});
router.delete('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui as pendências escolhidas: { ids }, tudo ou nada. Grava o log de alteração de cada uma. 1069.04.' */
    fila.excluir(req, res);
});
router.get('/produto/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Vínculo do produto com a API Distribuidor em cada empresa com a integração e liberada ao usuário. { id, descricao, ativo, pode_alterar, pode_enviar, empresas: [{ empresa_id, empresa_nome, integracao_ativa, processado_por, enviar_produtos, situacao (S ativo, N inativo, vazio não enviado), codigo_enviado }] }. 1069.01, 1014.01 ou 315.01.' */
    fila.produto(req, res);
});
router.put('/produto/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava o vínculo nas empresas enviadas (as demais ficam como estão): { empresas: [{ empresa_id, situacao (S|N|vazio = não enviar) }] }. 422 com a lista dos problemas. 1069.03, 1014.03 ou 315.03.' */
    fila.salvarProduto(req, res);
});
router.post('/produto/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Enviar agora: põe o produto na fila das empresas liberadas que enviam pela web e em que ele tem vínculo. { message, empresas }. 409 sem empresa. 1069.03.' */
    fila.enviarProduto(req, res);
});

module.exports = router;
