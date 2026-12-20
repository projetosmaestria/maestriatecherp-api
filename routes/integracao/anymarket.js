const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const anymarket = require('../../controllers/integracao/anymarket');
const pedidosAM = require('../../controllers/integracao/anymarket_pedidos');
const filaAM = require('../../controllers/integracao/anymarket_fila');

/* Integração AnyMarket (api.anymarket.com.br, API v2): configuração por empresa, pedidos lidos do feed, fila de envio
   (estoque, preço, nota, XML, rastreio e cancelamento) e vínculos dos cadastros. Permissão 1014 - Parâmetros das
   integrações (ou 315); ações 433.50 (Integrar Objetos AnyMarket), 433.51 (Sincronizar Pedidos AnyMarket) e 433.52
   (Excluir Pendências AnyMarket). Levantamento e decisões: docs/integracao_anymarket/. */

router.get('/ativa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Se alguma empresa liberada ao usuário tem a integração AnyMarket ligada: { ativa, empresas: [códigos] }. Os cadastros (produtos, grades, padronizados, fornecedores) mostram o Mais ações &quot;AnyMarket&quot; só quando ativa.' */
    anymarket.ativa(req, res);
});
router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração da integração AnyMarket da empresa. O token nunca volta: só possui_token, token_do_desktop e tipo_autenticacao (TOKEN|OAUTH). Campos (S/N salvo indicação): ativo, processado_por (WEB|DESKTOP), url, automatica_desktop; Dados: integrar_produto, integrar_preco, tabela_preco_produto_id; Estoques: integrar_estoque, calculo_estoque (ESTOQUE_ATUAL|ESTOQUE_REAL|ESTOQUE_CUSTOMIZADO), formula_estoque, formula_marcacoes [chaves], produto_estoque_por (SKU|PARTNER_ID), setores [códigos], setores_nomes [{ setor, nome }]; Pedidos: importar_pagos, pagos_como (PEDIDO|ORCAMENTO), importar_pendentes, importar_fulfillment, remover_full_sem_endereco, cancelar_no_sax, cancelar_aprovados, data_pedido (DATA_ANYMARKET|DATA_ATUAL), produto_pedido_por (SKU|PARTNER_ID), tabela_preco_pedido_id, tipo_recebimento_padrao_id, forma_pagamento_padrao_id, setor_pedido_id, tipo_pedido_id, vendedor_padrao_id (+ _nome), transportadora_padrao_id (+ _nome), transportadora_por_estado, separar_produtos, estoque_ao_importar, enviado_ao_faturar, atualizar_conemb, atualizar_ocoren, confirmar_feed, nome_cobranca, endereco_cobranca, calcular_ipi; Vendedores: vendedores [{ vendedor, nome, marketplace, gerar_parcela (UNICA|TODAS), tipo_anuncio (TODOS|MERCADOLIVRE_CLASSICO|MERCADOLIVRE_PREMIUM), preencher_frete }]. Também formula_partes [{ chave, rotulo }], ambiente { chamadas_liberadas, rotina_agendada, cifra_configurada } e contagens { pedidos_pendentes, pedidos_com_pendencia, fila, chamadas_com_erro_24h }. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    anymarket.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração com os mesmos campos do GET (os ausentes ficam como estão). token, client_id e client_secret vazios mantêm os atuais (gravados cifrados; a coluna TOKEN do desktop nunca é alterada). formula_marcacoes [chaves de formula_partes] monta a fórmula do estoque customizado. setores [códigos] e vendedores [{ marketplace, vendedor, gerar_parcela, tipo_anuncio, preencher_frete }] trocam a lista inteira. processado_por WEB desliga a integração automática do desktop. Ativa e processada pela WEB exige: token, tipo_recebimento_padrao_id, vendedor padrão ou vendedores por marketplace, pedidos pagos ou aguardando marcados, tabela_preco_produto_id (com integrar_preco) e setores (com integrar_estoque). 422 com campos: [problemas]; 409 sem a chave de criptografia no servidor. Grava o log de alteração. 1014.03 ou 315.03.' */
    anymarket.salvar(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa o acesso (GET orders e orders/feeds) com o gravado da empresa e o digitado na tela: { empresa_id, url?, token? }. Só consultas. Resposta { ok, etapa, motivo, pedidos_total, feed_pendente, avisos }. 1014.06 ou 315.03.' */
    anymarket.testar(req, res);
});

// Pedidos lidos da AnyMarket: acompanhamento e ações. Consultar 1014.01/315.01; sincronizar e importar de novo 433.51;
// descartar pendência 433.52. Visibilidade pelas empresas liberadas ao usuário.
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedidos lidos da AnyMarket: offset, limit, ordem, busca (número no marketplace, código na AnyMarket ou no SAX, cliente, CPF/CNPJ, pendência), situacao (AGUARDANDO, IMPORTADO, COM_ERRO, DESCARTADO, CANCELADO; várias por vírgula), com_pendencia=1, marketplace, fulfillment (S/N), empresa, data_inicial, data_final (data do pedido), avancado, somente_total=1. { total, data: [{ id, empresa, anymarket_id, marketplace, marketplace_numero, conta, fulfillment, data_pedido, cliente_nome, cliente_documento, valor_total, status_anymarket, status_anymarket_nome, situacao, situacao_nome, pendencia, avisos, tentativas, proxima_tentativa, feed_pendente, pedido_id, pedido_situacao, pedido_situacao_nome, pedido_total, retorno_status, retorno_status_nome, retorno_rastreio, pode_reprocessar, pode_descartar }] }. 1014.01 ou 315.01.' */
    pedidosAM.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos pedidos da AnyMarket (campos, opções e filtros prontos).' */
    pedidosAM.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Importar de novo: lê os pedidos na AnyMarket e importa, zerando as tentativas: { ids }. Tudo ou nada (409 se algum está cancelado ou já importado sem pendência, ou se a empresa é processada pelo desktop). { message, resultados: [{ id, anymarket_id, resultado, pendencia, pedido_id }] }. 433.51.' */
    pedidosAM.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Descarta a pendência: { ids }. Com erro/aguardando vira DESCARTADO (não entra no SAX); importado só perde a pendência. Tudo ou nada. 433.52.' */
    pedidosAM.descartar(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedido da AnyMarket: dados da importação, resumo (itens, totais, pagamento, entrega), pendencias, avisos_lista, mensagem e o pedido do SAX. 1014.01 ou 315.01.' */
    pedidosAM.detalhe(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Lê o feed de pedidos da AnyMarket e importa agora (e repete os com erro cuja espera venceu). { message, lidos, importados, aprovados, cancelados, com_pendencia, com_erro, sem_mudanca, ignorados, confirmados, mensagens }. 409 se desligada, processada pelo desktop ou já em andamento; 502 se a AnyMarket não responde. 433.51.' */
    pedidosAM.sincronizar(req, res);
});
router.get('/empresa/:id/log', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Log das chamadas à AnyMarket: offset, limit, erros=1. 1014.01 ou 315.01.' */
    pedidosAM.log(req, res);
});

// Fila de envio à AnyMarket. Consultar 1014.01/315.01; enviar 433.50; excluir 433.52. Só na empresa processada pela web.
router.get('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pendências ANYMARKET da empresa (pendencias_integracao): situacao (aguardando, com_erro, esgotada, nao_enviado = catálogo, que fica para a etapa 2; várias por vírgula), objeto (PRECO_PRODUTO, ESTOQUE_PRODUTO, STATUS_PEDIDO, XML_NOTA_FISCAL, NOTA_FISCAL, RASTREIO_TRANSPORTADORA ou do catálogo), busca, offset, limit. { total, contagem: { total, aguardando, com_erro, esgotada, nao_enviado }, data: [{ id, objeto, objeto_nome, id_objeto (estoque: linha de prod_setor), produto_id, descricao, resultado, tentativas, situacao, situacao_nome, data_cadastro, data_integracao, pode_reenviar }] }. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    filaAM.listar(req, res);
});
router.post('/empresa/:id/fila/reenviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora as pendências escolhidas, mesmo as que esgotaram as tentativas: { ids }. Tudo ou nada: 404 se alguma não existe mais, 409 se alguma for do catálogo (etapa 2) ou a empresa for processada pelo desktop, 422 sem ids. { message, processadas, enviadas, erros, itens: [{ id, objeto, id_objeto, ok, aguardar, mensagem }] }. 433.50.' */
    filaAM.reenviar(req, res);
});
router.post('/empresa/:id/fila/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Procura notas autorizadas, XML, rastreios e cancelamentos ainda não avisados à AnyMarket e envia a fila da empresa (como a rotina de cada minuto). { message, varredura: { notas, xmls, rastreios, cancelamentos }, processadas, enviadas, erros, itens }. 409 se desligada ou processada pelo desktop. 433.50.' */
    filaAM.enviar(req, res);
});
router.post('/empresa/:id/fila/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Põe na fila o estoque e o preço de todos os produtos marcados para a AnyMarket na empresa. { message, estoque, preco }. 409 se desligada ou processada pelo desktop. 433.50.' */
    filaAM.conferir(req, res);
});
router.delete('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui as pendências escolhidas: { ids }, tudo ou nada (404 se alguma não existe mais). Nota, XML, rastreio e cancelamento excluídos ficam marcados como avisados (não voltam à fila). Grava o log de alteração de cada uma. 433.52.' */
    filaAM.excluir(req, res);
});

// Vínculos dos cadastros com a AnyMarket (Mais ações > AnyMarket). Consultar 1014.01/315.01; gravar 1014.03/315.03 ou
// 433.50; enviar agora 433.50.
router.get('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Vínculo com a AnyMarket do registro (tipo = produto, grade ou padronizado; id = código do SAX) em cada empresa com a integração e liberada ao usuário. { tipo, id, descricao, ativo, grade (só produto), pode_alterar, pode_enviar, empresas: [{ empresa_id, empresa_nome, integracao_ativa (S/N), processado_por (WEB|DESKTOP), integrar (S/N), prazo_adicional (dias), controle_preco (SKU|SKU_MARKETPLACE|COST), atualizar_cadastro (S/N), codigos: [{ codigo, tipo (SKU|ID) }] }] } (padronizado: só codigos). 404 tipo ou registro inexistente. 1014.01 ou 315.01.' */
    filaAM.vinculos(req, res);
});
router.put('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava o vínculo nas empresas enviadas (as demais ficam como estão): { empresas: [{ empresa_id, integrar (S/N), prazo_adicional (0 a 999), controle_preco (SKU|SKU_MARKETPLACE|COST), atualizar_cadastro (S/N), codigos: [{ codigo (até 20 caracteres), tipo (SKU|ID) }] }] } (padronizado: só codigos). Troca a lista de códigos de cada empresa enviada, numa transação, e grava o log de alteração no registro. 422 com a lista dos problemas, inclusive código já usado por OUTRO registro do mesmo tipo na mesma empresa (usados: [{ empresa, codigo, registro, descricao }]). 409 sem empresa com a integração. 1014.03, 315.03 ou 433.50.' */
    filaAM.salvarVinculos(req, res);
});
router.post('/vinculos/:tipo/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Enviar agora: põe na fila o estoque e o preço do produto (tipo produto) ou de cada variação ativa da grade (tipo grade) em cada empresa liberada, com a integração ligada e em que o produto está marcado. Empresas processadas pelo desktop recebem a pendência para o desktop enviar. { message, empresas: [{ empresa, produtos, estoque, preco, por }] }. 409 sem empresa marcada; 422 para padronizado. 433.50.' */
    filaAM.enviarVinculo(req, res);
});
router.get('/transportadora/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Vínculo da transportadora (fornecedor) com a AnyMarket: { fornecedor_id, nome, codigos: [nomes da forma de envio na AnyMarket], estados: [UFs atendidas], pode_alterar }. A importação do pedido escolhe a transportadora pela UF do cliente (com a opção da integração), depois pelo código do envio, depois a padrão. 1014.01 ou 315.01.' */
    filaAM.transportadora(req, res);
});
router.put('/transportadora/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava o vínculo da transportadora: { codigos: [até 50, até 100 caracteres], estados: [UFs] } (troca as listas). 422 com a lista dos problemas, inclusive código já usado por outra transportadora. Grava o log de alteração no fornecedor. 1014.03, 315.03 ou 433.50.' */
    filaAM.salvarTransportadora(req, res);
});

module.exports = router;
