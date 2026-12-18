const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const lojaintegrada = require('../../controllers/integracao/lojaintegrada');
const pedidosLI = require('../../controllers/integracao/lojaintegrada_pedidos');
const filaLI = require('../../controllers/integracao/lojaintegrada_fila');

/* Integração Loja Integrada (api.awsli.com.br): configuração por empresa, de-para das formas de pagamento e pedidos lidos
   da loja. Permissão 1014 - Parâmetros das integrações (ou 315); ações 433.65 a 433.67. Levantamento:
   docs/integracao_lojaintegrada/. */

router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração da integração Loja Integrada da empresa (as chaves nunca voltam: só possui_chave_api e possui_chave_aplicacao), listas de setores e de cupons × vendedores, ambiente (chamadas liberadas, rotina agendada, chave de criptografia) e contagens. 1014.01 ou 315.01.' */
    lojaintegrada.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração: { ativo, processado_por (WEB|DESKTOP; WEB desliga a automação do desktop), url (vazio = api.awsli.com.br), chave_api, chave_aplicacao (vazias mantêm as atuais), tipo_recebimento_padrao_id, forma_pagamento_padrao_id; pedidos: importar_pagos, pagos_como (PEDIDO|ORCAMENTO), importar_aguardando, importar_em_analise, cancelar_no_sax (S/N), tabela_preco_pedido_id, vendedor_padrao_id, setor_pedido_id, transportadora_padrao_id, frete_pedido (C|F|T|R|D|S), transportadora_por_estado (S/N), ultima_leitura_pedidos, vendedores_cupom [{ cupom, vendedor }] (troca a lista); estoque: integrar_estoque, calculo_estoque (ESTOQUE_ATUAL|ESTOQUE_REAL|ESTOQUE_CUSTOMIZADO), formula_estoque, setores_estoque [códigos] (troca a lista); preço: integrar_preco, tabela_preco_produto_id, enviar_custo; retorno: enviar_nota, situacao_faturado, enviado_ao_faturar, enviar_rastreio, enviar_cancelamento, conferencia_noturna (S/N) }. Ativa e processada pela WEB exige vendedor_padrao_id e tipo_recebimento_padrao_id. 422 com a lista dos campos. 1014.03 ou 315.03.' */
    lojaintegrada.salvar(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa as chaves (GET pedido/search, situacao e pagamento) com o gravado da empresa e o digitado na tela: { empresa_id, url?, chave_api?, chave_aplicacao? }. Só consultas. 1014.06 ou 315.03.' */
    lojaintegrada.testar(req, res);
});
router.get('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'De-para das formas de pagamento da loja (forma_pagamento.codigo) para tipo de recebimento e forma de pagamento, o tipo padrão e as formas vistas nos pedidos sem de-para. 1014.01 ou 315.01.' */
    lojaintegrada.pagamentos(req, res);
});
router.put('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a lista inteira do de-para: { formas: [{ forma, descricao, tipo_recebimento_id, forma_pagamento_id? }], tipo_recebimento_padrao_id? }. Formas fora da lista são removidas. 422 com a lista dos problemas. 1014.03 ou 315.03.' */
    lojaintegrada.salvarPagamentos(req, res);
});

// Pedidos lidos da loja: acompanhamento e ações. Consultar 1014.01/315.01; sincronizar e reprocessar 433.66;
// descartar pendência 433.67. Visibilidade pelas empresas liberadas ao usuário.
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedidos lidos da loja: offset, limit, ordem, busca, situacao (P,I,E,G,C), com_pendencia=1, empresa, data_inicial, data_final (data do pedido na loja), avancado, somente_total=1. { total, data }. 1014.01 ou 315.01.' */
    pedidosLI.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos pedidos da loja.' */
    pedidosLI.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Lê de novo na loja e importa: { ids }. Tudo ou nada (409 se algum não pode). 433.66.' */
    pedidosLI.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Descarta a pendência: { ids }. Com erro/aguardando vira descartado (não entra no SAX); importado só perde o aviso. Tudo ou nada. 433.67.' */
    pedidosLI.descartar(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedido da loja: dados da importação, resumo (itens, totais, pagamento, entrega), pendências e o pedido do SAX. 1014.01 ou 315.01.' */
    pedidosLI.detalhe(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Importa agora os pedidos alterados na loja desde a última leitura (e repete os com erro). 409 se desligada ou processada pelo desktop. 433.66.' */
    pedidosLI.sincronizar(req, res);
});
router.get('/empresa/:id/log', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Log das chamadas à loja: offset, limit, erros=1. 1014.01 ou 315.01.' */
    pedidosLI.log(req, res);
});

// Fila de envio à loja (etapas 3 a 5: estoque, preço, nota, rastreio e situação do pedido). Consultar 1014.01/315.01;
// enviar 433.65 (Integrar Objetos Loja Integrada); excluir 433.67. Só na empresa processada pela web.
router.get('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pendências LOJA_INTEGRADA da empresa (pendencias_integracao): situacao (aguardando, com_erro, esgotada, nao_enviado = objeto que a integração não envia; várias por vírgula), objeto (ESTOQUE_PRODUTO, PRECO_PRODUTO, NOTA_FISCAL, RASTREIO_TRANSPORTADORA, STATUS_PEDIDO), busca (código, produto, descrição ou resultado), offset, limit. { total, contagem: { total, aguardando, com_erro, esgotada, nao_enviado }, data: [{ id, objeto, objeto_nome, id_objeto (estoque: linha de prod_setor), produto_id, descricao, resultado, tentativas, situacao, situacao_nome, data_cadastro, data_integracao, pode_reenviar }] }. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    filaLI.listar(req, res);
});
router.post('/empresa/:id/fila/reenviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora as pendências escolhidas, mesmo as que esgotaram as tentativas: { ids }. Tudo ou nada: 404 se alguma não existe mais, 409 se alguma for de objeto que a integração não envia ou a empresa for processada pelo desktop, 422 sem ids. { message, processadas, enviadas, erros, itens: [{ id, objeto, id_objeto, ok, aguardar, mensagem }] }. 433.65.' */
    filaLI.reenviar(req, res);
});
router.post('/empresa/:id/fila/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Procura notas autorizadas, rastreios e cancelamentos ainda não avisados à loja e envia a fila da empresa (como a rotina de cada minuto). { message, varredura: { notas, rastreios, cancelamentos }, processadas, enviadas, erros, itens }. 409 se desligada ou processada pelo desktop. 433.65.' */
    filaLI.enviar(req, res);
});
router.post('/empresa/:id/fila/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Põe na fila o estoque e o preço de todos os produtos ligados à loja na empresa (a conferência noturna, sob demanda). { message, estoque, preco }. 409 se desligada ou processada pelo desktop. 433.65.' */
    filaLI.conferir(req, res);
});
router.delete('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui as pendências escolhidas: { ids }, tudo ou nada (404 se alguma não existe mais). Nota, rastreio e cancelamento excluídos ficam marcados como avisados (não voltam à fila). Grava o log de alteração de cada uma. 433.67.' */
    filaLI.excluir(req, res);
});

// Vínculo de produto, grade e serviço padronizado com a loja, por empresa (Mais ações > Loja Integrada; tela do desktop
// Produto Loja Integrada). Consultar 1014.01/315.01; gravar 1014.03/315.03 ou 433.65; enviar agora 433.65.
router.get('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Vínculo com a Loja Integrada do registro (tipo = produto, grade ou padronizado; id = código do SAX) em cada empresa com a integração e liberada ao usuário. { tipo, id, descricao, ativo, grade (só produto), pode_alterar, pode_enviar, empresas: [{ empresa_id, empresa_nome, integracao_ativa (S/N), processado_por (WEB|DESKTOP), integrar (S/N), prazo_adicional (dias, vai à loja em situacao_em_estoque), codigos: [códigos do registro na loja] }] }. 404 tipo ou registro inexistente; 422 código inválido. 1014.01 ou 315.01.' */
    filaLI.vinculos(req, res);
});
router.put('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava o vínculo nas empresas enviadas (as demais ficam como estão): { empresas: [{ empresa_id, integrar (S/N), prazo_adicional (0 a 999 dias, vazio = 0), codigos: [até 50 códigos da loja, até 20 caracteres, letras, números, - e _] }] }. Troca a lista de códigos de cada empresa enviada, numa transação, e grava o log de alteração no registro (Produto, Grade de produtos ou Padronizado). 422 com a lista dos problemas: empresa sem a integração ou não liberada, código vazio/repetido/inválido, prazo fora do limite, e código já usado por OUTRO registro do mesmo tipo na mesma empresa (usados: [{ empresa, codigo, registro, descricao }]). 409 sem empresa com a integração. Responde como o GET, com message. 1014.03, 315.03 ou 433.65.' */
    filaLI.salvarVinculos(req, res);
});
router.post('/vinculos/:tipo/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Enviar agora: põe na fila o estoque e o preço do produto (tipo produto) ou de cada variação ativa da grade (tipo grade) em cada empresa liberada, com a integração ligada e em que o produto está marcado e tem código da loja. Empresas processadas pelo desktop recebem a pendência para o desktop enviar. { message, empresas: [{ empresa, produtos, estoque, preco, por (WEB|DESKTOP) }] }. 409 sem empresa marcada; 422 para padronizado (não tem estoque nem preço na loja). 433.65.' */
    filaLI.enviarVinculo(req, res);
});

module.exports = router;
