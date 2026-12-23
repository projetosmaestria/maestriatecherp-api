const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const commerceplus = require('../../controllers/integracao/commerceplus');
const pedidosLoja = require('../../controllers/integracao/commerceplus_pedidos');
const filaLoja = require('../../controllers/integracao/commerceplus_fila');

/* Integração Commerceplus: configuração por empresa, de-para das instituições de pagamento, ligações com
   fornecedores, pedidos lidos da loja, fila de envio e vínculos. Permissão 1014 - Parâmetros das integrações (ou 315); ações 433.53 a 433.55. Levantamento:
   docs/integracao_commerceplus/. */

router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração da integração Commerceplus da empresa (as senhas nunca voltam: só possui_senha e possui_ftp_senha), setores de estoque, ambiente (chamadas liberadas, rotina agendada, chave de criptografia) e contagens. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    commerceplus.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração (campo ausente fica como está): { ativo, processado_por (WEB|DESKTOP; WEB desliga a integração automática do desktop), url (endereço da API da loja), usuario, senha (vazia mantém a atual); pedidos: sincronizar_pedidos (aprovados entram como pedido), sincronizar_orcamentos (aguardando pagamento entram como orçamento), tipo_recebimento_padrao_id, tipo_recebimento_cartao_id (instituição informada pela loja sem ligação), forma_pagamento_padrao_id, vendedor_padrao_id, setor_pedido_id, tabela_preco_pedido_id, frete_pedido (C|F|T|R|D|S), separar_produtos, estoque_ao_importar, enviar_xml (S/N); estoque: integrar_estoque, calculo_estoque (ESTOQUE_ATUAL|ESTOQUE_REAL|ESTOQUE_CUSTOMIZADO), formula_estoque, setores_estoque [códigos] (troca a lista); preço: integrar_preco, tabela_preco_produto_id; conferencia_noturna; produto: integrar_produto, caracteristica_largura_id, caracteristica_altura_id, caracteristica_comprimento_id, mpn (IDENTIFICACAO_1|IDENTIFICACAO_2); fotos: ftp_servidor, ftp_usuario, ftp_senha (vazia mantém), ftp_seguro (S/N), ftp_url_imagens }. Ativa e processada pela WEB exige uma das importações, vendedor_padrao_id e tipo_recebimento_padrao_id. 422 com a lista dos campos. 1014.03 ou 315.03.' */
    commerceplus.salvar(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa o acesso (primeira página de cada consulta de pedidos e, com FTP informado, a entrada nele) com o gravado da empresa e o digitado na tela: { empresa_id, url?, usuario?, senha?, ftp_servidor?, ftp_usuario?, ftp_senha?, ftp_seguro?, ftp_url_imagens? }. Devolve { ok, etapa, motivo, pedidos, orcamentos, formas_pagamento, canais, transportadoras, ftp, avisos }. Só consultas. 1014.06 ou 315.03.' */
    commerceplus.testar(req, res);
});
router.get('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Ligação da instituição de pagamento da loja (CNPJ, cnpjinstituicaopagamento) com o tipo de recebimento e a forma de pagamento, o tipo padrão, as instituições vistas nos pedidos sem ligação e o fornecedor do SAX com o mesmo CNPJ (fornecedor; null = o pedido entra sem o intermediador do pagamento). 1014.01 ou 315.01.' */
    commerceplus.pagamentos(req, res);
});
router.put('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a lista inteira: { formas: [{ forma (CNPJ da instituição), descricao, tipo_recebimento_id, forma_pagamento_id? }], tipo_recebimento_padrao_id? }. Instituições fora da lista são removidas. 422 com a lista dos problemas. 1014.03 ou 315.03.' */
    commerceplus.salvarPagamentos(req, res);
});
router.get('/canais', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Canais de venda da loja ligados ao fornecedor intermediador (fornecedor_marketplaces_ids, MARKETPLACE = COMMERCEPLUS) e tipos de frete ligados à transportadora (cad_forn.COMMERCEPLUS_ID). Valem para todas as empresas. { canais: [{ id, canal, fornecedor, fornecedor_nome }], envios: [{ forma_envio, fornecedor, fornecedor_nome }] }. 1014.01 ou 315.01.' */
    commerceplus.canais(req, res);
});
router.put('/canais', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava as listas inteiras (a que não vier fica como está): { canais: [{ canal, fornecedor }], envios: [{ forma_envio (tipo do frete na loja), fornecedor (transportadora) }] }. Canal ou tipo repetido, transportadora em dois tipos e fornecedor inexistente voltam 422 com a lista. Grava o log no fornecedor. 1014.03 ou 315.03.' */
    commerceplus.salvarCanais(req, res);
});

// Pedidos lidos da loja: acompanhamento e ações. Consultar 1014.01/315.01; sincronizar e reprocessar 433.54;
// descartar pendência 433.55. Visibilidade pelas empresas liberadas ao usuário.
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedidos lidos da loja: offset, limit, ordem, busca (número, cliente, documento, canal, pendência ou pedido do SAX), situacao (P,I,E,G), com_pendencia=1, empresa, data_inicial, data_final (data do pedido na loja), avancado, somente_total=1. { total, data: [{ id, empresa, numero, data_pedido, cliente_nome, cliente_documento, valor_total, status_loja, canal_venda, forma_pagamento, situacao, pendencia, tentativas, pedido_id, pedido_situacao, pedido_total, pode_reprocessar, pode_descartar }] }. 1014.01 ou 315.01.' */
    pedidosLoja.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos pedidos da loja.' */
    pedidosLoja.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Lê de novo na loja (GET v1/pedidos/<id>) e importa: { ids }. Tudo ou nada (409 se algum não pode). 433.54.' */
    pedidosLoja.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Descarta a pendência: { ids }. Com erro/aguardando vira descartado (não entra no SAX); importado só perde o aviso. Tudo ou nada. 433.55.' */
    pedidosLoja.descartar(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedido da loja: dados da importação, resumo (itens, totais, pagamento, canal, envio, entrega), pendências, o pedido do SAX e falta { transportadora, intermediador } (true = precisa ser ligado para o pedido entrar). 1014.01 ou 315.01.' */
    pedidosLoja.detalhe(req, res);
});
router.post('/pedidos/:id/ligar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Liga o que falta para o pedido entrar: { tipo (transportadora|intermediador), fornecedor }. A ligação (tipo do frete com a transportadora, ou canal de venda com o fornecedor intermediador) vale para todas as empresas e pedidos; em seguida reprocessa os pedidos com erro que esperavam a mesma ligação (até 20). { message, codigo, resultados: [{ id, numero, resultado, pedido_id, pendencia }] }. 404 pedido inexistente ou de empresa não liberada; 409 se já está no SAX, se não falta a ligação ou se a transportadora já tem outro tipo de frete; 422 sem o fornecedor. 433.54.' */
    pedidosLoja.ligar(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Importa agora os pedidos aprovados e os que aguardam pagamento, conforme a configuração (todas as páginas; os que já entraram com o mesmo status são pulados; os com erro tentam de novo). { lidos, importados, aprovados, com_pendencia, com_erro, sem_mudanca, ignorados, mensagens }. 409 se desligada, processada pelo desktop ou sem importação ligada. 433.54.' */
    pedidosLoja.sincronizar(req, res);
});
router.get('/empresa/:id/log', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Log das chamadas à loja: offset, limit, erros=1. 1014.01 ou 315.01.' */
    pedidosLoja.log(req, res);
});

// Fila de envio à loja (cadastro, estoque, preço, nota e rastreio). Consultar 1014.01/315.01;
// enviar 433.53 (Integrar Objetos Commerceplus); excluir 433.55. Só na empresa processada pela web.
router.get('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pendências COMMERCEPLUS da empresa (pendencias_integracao): situacao (aguardando, com_erro, esgotada, nao_enviado = objeto que a integração não envia; várias por vírgula), objeto (PRODUTO, ESTOQUE_PRODUTO, PRECO_PRODUTO, NOTA_FISCAL, XML_NOTA_FISCAL, RASTREIO_TRANSPORTADORA), busca (código, produto, descrição ou resultado), offset, limit. { total, contagem: { total, aguardando, com_erro, esgotada, nao_enviado }, data: [{ id, objeto, objeto_nome, id_objeto (código do que será enviado), produto_id, descricao, resultado, tentativas, situacao, situacao_nome, data_cadastro, data_integracao, pode_reenviar }] }. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    filaLoja.listar(req, res);
});
router.post('/empresa/:id/fila/reenviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora as pendências escolhidas, mesmo as que esgotaram as tentativas: { ids }. Tudo ou nada: 404 se alguma não existe mais, 409 se alguma for de objeto que a integração não envia ou a empresa for processada pelo desktop, 422 sem ids. { message, processadas, enviadas, erros, itens: [{ id, objeto, id_objeto, ok, aguardar, mensagem }] }. 433.53.' */
    filaLoja.reenviar(req, res);
});
router.post('/empresa/:id/fila/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora a fila da empresa (como a rotina de cada minuto). { message, processadas, enviadas, erros, itens }. 409 se desligada ou processada pelo desktop. 433.53.' */
    filaLoja.enviar(req, res);
});
router.post('/empresa/:id/fila/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Põe na fila o estoque e o preço de todos os produtos ligados à loja na empresa (a conferência noturna, sob demanda). { message, estoque, preco }. 409 se desligada ou processada pelo desktop. 433.53.' */
    filaLoja.conferir(req, res);
});
router.delete('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui as pendências escolhidas: { ids }, tudo ou nada (404 se alguma não existe mais). Grava o log de alteração de cada uma. 433.55.' */
    filaLoja.excluir(req, res);
});

// Vínculo de produto e grade com a loja, por empresa (Mais ações > Commerceplus; tela do desktop
// Produto Commerceplus). Consultar 1014.01/315.01; gravar 1014.03/315.03 ou 433.53; enviar agora 433.53.
router.get('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Vínculo com a Commerceplus do registro (tipo = produto ou grade; id = código do SAX) em cada empresa com a integração e liberada ao usuário. { tipo, id, descricao, ativo, grade (só produto), pode_alterar, pode_enviar, empresas: [{ empresa_id, empresa_nome, integracao_ativa (S/N), processado_por (WEB|DESKTOP), integrar (S/N), ativo (S/N: liberado para venda na loja), codigos: [SKUs do registro na loja; vazio = o próprio código do produto] }] }. 404 tipo ou registro inexistente; 422 código inválido. 1014.01 ou 315.01.' */
    filaLoja.vinculos(req, res);
});
router.put('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava o vínculo nas empresas enviadas (as demais ficam como estão): { aplicar_produtos (S/N, só grade: leva o integrar e o ativo de cada empresa aos produtos da grade), empresas: [{ empresa_id, integrar (S/N), ativo (S/N), codigos: [até 50 SKUs, até 20 caracteres, letras, números, - e _] }] }. Troca a lista de códigos de cada empresa enviada, numa transação, e grava o log de alteração no registro. 422 com a lista dos problemas, inclusive código já usado por outro registro do mesmo tipo na mesma empresa (usados: [{ empresa, codigo, registro, descricao }]). 409 sem empresa com a integração. Responde como o GET, com message. 1014.03, 315.03 ou 433.53.' */
    filaLoja.salvarVinculos(req, res);
});
router.post('/vinculos/:tipo/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Enviar agora: põe na fila o cadastro, o estoque e o preço do produto (tipo produto) ou de cada variação ativa da grade (tipo grade) em cada empresa liberada, com a integração ligada e em que o produto está marcado. Empresas processadas pelo desktop recebem a pendência para o desktop enviar. { message, empresas: [{ empresa, produtos, cadastro, estoque, preco, por (WEB|DESKTOP) }] }. 409 sem empresa marcada. 433.53.' */
    filaLoja.enviarVinculo(req, res);
});

module.exports = router;
