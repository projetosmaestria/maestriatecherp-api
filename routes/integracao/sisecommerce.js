const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const sisecommerce = require('../../controllers/integracao/sisecommerce');
const pedidosSis = require('../../controllers/integracao/sisecommerce_pedidos');
const filaSis = require('../../controllers/integracao/sisecommerce_fila');

/* Integração SIS eCommerce: configuração por empresa, de-para das formas de pagamento e pedidos lidos
   da loja. Permissão 1014 - Parâmetros das integrações (ou 315); ações 433.71 a 433.73. Levantamento:
   docs/integracao_sisecommerce/. */

router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração da integração SIS eCommerce da empresa (o token nunca volta: só possui_token), listas de setores de estoque e de cupons/canais × vendedores, ambiente (chamadas liberadas, rotina agendada, chave de criptografia) e contagens. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    sisecommerce.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração: { ativo, processado_por (WEB|DESKTOP; WEB desliga a integração automática do desktop), url (endereço da API da loja), apelido_loja, token (vazio mantém o atual); pedidos: status_pedido_id (status da loja que entra como pedido aprovado), status_orcamento_id (status que entra como orçamento), tipo_recebimento_padrao_id, forma_pagamento_padrao_id, vendedor_padrao_id, setor_pedido_id, transportadora_padrao_id, frete_pedido (C|F|T|R|D|S), separar_produtos, calcular_ipi, estoque_ao_importar (S/N), vendedores_cupom [{ cupom, vendedor }] (código do cupom ou do canal de venda; troca a lista); estoque: integrar_estoque, calculo_estoque (ESTOQUE_ATUAL|ESTOQUE_REAL|ESTOQUE_CUSTOMIZADO), formula_estoque, setores_estoque [códigos] (troca a lista); preço: integrar_preco, tabela_preco_produto_id (preço enviado e tabela dos pedidos); conferencia_noturna (S/N) }. Ativa e processada pela WEB exige um dos status, vendedor_padrao_id e tipo_recebimento_padrao_id. 422 com a lista dos campos. 1014.03 ou 315.03.' */
    sisecommerce.salvar(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa o acesso (GET pedidos?status=<status>&pagina=1 de cada status configurado) com o gravado da empresa e o digitado na tela: { empresa_id, url?, apelido_loja?, token?, status_pedido_id?, status_orcamento_id? }. Devolve { ok, pedidos, orcamentos, formas_pagamento, canais, avisos }. Só consultas. 1014.06 ou 315.03.' */
    sisecommerce.testar(req, res);
});
router.get('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'De-para das formas de pagamento da loja (pagamento.forma_de_pagamento_id) para tipo de recebimento e forma de pagamento, o tipo padrão e as formas vistas nos pedidos sem de-para. 1014.01 ou 315.01.' */
    sisecommerce.pagamentos(req, res);
});
router.put('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a lista inteira do de-para: { formas: [{ forma, descricao, tipo_recebimento_id, forma_pagamento_id? }], tipo_recebimento_padrao_id? }. Formas fora da lista são removidas. 422 com a lista dos problemas. 1014.03 ou 315.03.' */
    sisecommerce.salvarPagamentos(req, res);
});
router.get('/canais', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Canais de venda da loja ligados ao fornecedor intermediador, com filial e centro de custo do pedido (fornecedor_marketplaces_ids, MARKETPLACE = SISECOMMERCE), e formas de envio ligadas à transportadora (cad_forn.SISECOMMERCE_ID). Valem para todas as empresas. { canais: [{ id, canal, fornecedor, fornecedor_nome, filial, centro_custo, centro_custo_nome }], envios: [{ forma_envio, fornecedor, fornecedor_nome }] }. 1014.01 ou 315.01.' */
    sisecommerce.canais(req, res);
});
router.put('/canais', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava as listas inteiras (a que não vier fica como está): { canais: [{ canal (nome ou código do canal na loja), fornecedor, filial?, centro_custo? }], envios: [{ forma_envio (código na loja), fornecedor (transportadora) }] }. Canal ou forma repetidos, transportadora em duas formas, códigos inexistentes e filial não liberada voltam 422 com a lista. Grava o log no fornecedor. 1014.03 ou 315.03.' */
    sisecommerce.salvarCanais(req, res);
});

// Pedidos lidos da loja: acompanhamento e ações. Consultar 1014.01/315.01; sincronizar e reprocessar 433.72;
// descartar pendência 433.73. Visibilidade pelas empresas liberadas ao usuário.
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedidos lidos da loja: offset, limit, ordem, busca (número, cliente, documento, canal, pendência ou pedido do SAX), situacao (P,I,E,G), com_pendencia=1, empresa, data_inicial, data_final (data do pedido na loja), avancado, somente_total=1. { total, data: [{ id, empresa, numero, data_pedido, cliente_nome, cliente_documento, valor_total, status_loja, canal_venda, forma_pagamento, situacao, pendencia, tentativas, pedido_id, pedido_situacao, pedido_total, pode_reprocessar, pode_descartar }] }. 1014.01 ou 315.01.' */
    pedidosSis.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos pedidos da loja.' */
    pedidosSis.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Lê de novo na loja (GET pedidos/<id>) e importa: { ids }. Tudo ou nada (409 se algum não pode). 433.72.' */
    pedidosSis.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Descarta a pendência: { ids }. Com erro/aguardando vira descartado (não entra no SAX); importado só perde o aviso. Tudo ou nada. 433.73.' */
    pedidosSis.descartar(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedido da loja: dados da importação, resumo (itens, totais, pagamento, entrega), pendências e o pedido do SAX. 1014.01 ou 315.01.' */
    pedidosSis.detalhe(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Importa agora os pedidos dos status de orçamento e de pedido configurados (todas as páginas; os que já entraram com o mesmo status são pulados; os com erro tentam de novo). { lidos, importados, aprovados, com_pendencia, com_erro, sem_mudanca, ignorados, mensagens }. 409 se desligada, processada pelo desktop ou sem status. 433.72.' */
    pedidosSis.sincronizar(req, res);
});
router.get('/empresa/:id/log', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Log das chamadas à loja: offset, limit, erros=1. 1014.01 ou 315.01.' */
    pedidosSis.log(req, res);
});

// Fila de envio à loja (estoque e preço). Consultar 1014.01/315.01;
// enviar 433.71 (Sincronizar Dados SISeCommerce); excluir 433.73. Só na empresa processada pela web.
router.get('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pendências SISECOMMERCE da empresa (pendencias_integracao): situacao (aguardando, com_erro, esgotada, nao_enviado = objeto que a integração não envia; várias por vírgula), objeto (ESTOQUE_PRODUTO, PRECO_PRODUTO), busca (código, produto, descrição ou resultado), offset, limit. { total, contagem: { total, aguardando, com_erro, esgotada, nao_enviado }, data: [{ id, objeto, objeto_nome, id_objeto (produto), produto_id, descricao, resultado, tentativas, situacao, situacao_nome, data_cadastro, data_integracao, pode_reenviar }] }. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    filaSis.listar(req, res);
});
router.post('/empresa/:id/fila/reenviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora as pendências escolhidas, mesmo as que esgotaram as tentativas: { ids }. Tudo ou nada: 404 se alguma não existe mais, 409 se alguma for de objeto que a integração não envia ou a empresa for processada pelo desktop, 422 sem ids. { message, processadas, enviadas, erros, itens: [{ id, objeto, id_objeto, ok, aguardar, mensagem }] }. 433.71.' */
    filaSis.reenviar(req, res);
});
router.post('/empresa/:id/fila/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora a fila da empresa (como a rotina de cada minuto). { message, processadas, enviadas, erros, itens }. 409 se desligada ou processada pelo desktop. 433.71.' */
    filaSis.enviar(req, res);
});
router.post('/empresa/:id/fila/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Põe na fila o estoque e o preço de todos os produtos ligados à loja na empresa (a conferência noturna, sob demanda). { message, estoque, preco }. 409 se desligada ou processada pelo desktop. 433.71.' */
    filaSis.conferir(req, res);
});
router.delete('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui as pendências escolhidas: { ids }, tudo ou nada (404 se alguma não existe mais). Grava o log de alteração de cada uma. 433.73.' */
    filaSis.excluir(req, res);
});

// Vínculo de produto, grade e serviço padronizado com a loja, por empresa (Mais ações > SIS eCommerce; tela do desktop
// Produto SIS eCommerce). Consultar 1014.01/315.01; gravar 1014.03/315.03 ou 433.71; enviar agora 433.71.
router.get('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Vínculo com a SIS eCommerce do registro (tipo = produto, grade ou padronizado; id = código do SAX) em cada empresa com a integração e liberada ao usuário. { tipo, id, descricao, ativo, grade (só produto), pode_alterar, pode_enviar, empresas: [{ empresa_id, empresa_nome, integracao_ativa (S/N), processado_por (WEB|DESKTOP), integrar (S/N), prazo_adicional (cross-docking em dias, guardado como no desktop, que não o envia à loja), codigos: [códigos do registro na loja] }] }. 404 tipo ou registro inexistente; 422 código inválido. 1014.01 ou 315.01.' */
    filaSis.vinculos(req, res);
});
router.put('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava o vínculo nas empresas enviadas (as demais ficam como estão): { aplicar_produtos (S/N, só grade: leva o integrar de cada empresa aos produtos da grade, como o desktop), empresas: [{ empresa_id, integrar (S/N), prazo_adicional (0 a 999 dias, vazio = 0), codigos: [até 50 códigos (id_sku) da loja, até 20 caracteres, letras, números, - e _] }] }. Troca a lista de códigos de cada empresa enviada, numa transação, e grava o log de alteração no registro (Produto, Grade de produtos ou Padronizado). 422 com a lista dos problemas: empresa sem a integração ou não liberada, código vazio/repetido/inválido, prazo fora do limite, e código já usado por OUTRO registro do mesmo tipo na mesma empresa (usados: [{ empresa, codigo, registro, descricao }]). 409 sem empresa com a integração. Responde como o GET, com message. 1014.03, 315.03 ou 433.71.' */
    filaSis.salvarVinculos(req, res);
});
router.post('/vinculos/:tipo/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Enviar agora: põe na fila o estoque e o preço do produto (tipo produto) ou de cada variação ativa da grade (tipo grade) em cada empresa liberada, com a integração ligada e em que o produto está marcado e tem código da loja. Empresas processadas pelo desktop recebem a pendência para o desktop enviar. { message, empresas: [{ empresa, produtos, estoque, preco, por (WEB|DESKTOP) }] }. 409 sem empresa marcada; 422 para padronizado (não tem estoque nem preço na loja). 433.71.' */
    filaSis.enviarVinculo(req, res);
});

module.exports = router;
