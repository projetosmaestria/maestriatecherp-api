const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const vinculosM2 = require('../../controllers/integracao/magento2_vinculos');
const magento2 = require('../../controllers/integracao/magento2');
const pedidosM2 = require('../../controllers/integracao/magento2_pedidos');
const filaM2 = require('../../controllers/integracao/magento2_fila');
const lojasM2 = require('../../controllers/integracao/magento2_lojas');

/* Integração Magento 2 (Adobe Commerce / Magento Open Source): configuração por empresa e de-para dos métodos de
   pagamento. Permissão 1014 - Parâmetros das integrações (ou 315). Levantamento: docs/integracao_magento2/. */

router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração da integração Magento 2 da empresa (token e chaves OAuth nunca voltam: só possui_*), ambiente (chamadas liberadas, rotina agendada, chave de criptografia) e contagens. 1014.01 ou 315.01.' */
    magento2.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração: { ativo, processado_por (WEB|DESKTOP), url, autenticacao (BEARER|OAUTH), token, consumer_key, consumer_secret, access_token, token_secret (vazios mantêm os atuais), website_id, modo_estoque (MSI|LEGADO), fonte_estoque, tipo_recebimento_padrao_id, forma_pagamento_padrao_id; estoque: integrar_estoque (S/N), calculo_estoque (ESTOQUE_ATUAL|ESTOQUE_REAL|ESTOQUE_CUSTOMIZADO), formula_estoque, setores_estoque [códigos] (troca a lista); preço: integrar_preco (S/N), tabelas_preco [{ tabela, grupo ('' = preço base) }] (troca a lista); retorno: comentario_faturado, status_faturado, enviar_fatura, enviado_ao_faturar, enviar_rastreio, enviar_cancelamento, notificar_cliente, conferencia_noturna (S/N); catálogo (etapa 6): conjunto_atributos_id, categoria_raiz_id, enviar_fotos (S/N), atributo_marca, atributo_largura, atributo_altura, atributo_comprimento, atributo_codigo_barras (código do atributo na loja; vazio = não envia), caracteristica_largura_id, caracteristica_altura_id, caracteristica_comprimento_id, fator_peso, atributos_grade [{ caracteristica_id, atributo }] (troca a lista) }. 422 com a lista dos campos. 1014.03 ou 315.03.' */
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

// Lojas (sites) do Magento 2 e o vendedor de cada loja. Lojas: 490 ou 1014/315; vendedores: 1014/315.
router.get('/lojas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Lojas (sites) do Magento 2, compartilhadas pelas empresas: { total, data: [{ id, codigo_loja (id do site na loja), descricao, ativo, usos: [textos] }] }. 490.01, 1014.01 ou 315.01.' */
    lojasM2.listar(req, res);
});
router.post('/lojas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Cadastra a loja: { codigo_loja, descricao, ativo (S/N) }. 422 com a lista dos campos (código obrigatório e sem repetição). 490.02, 1014.03 ou 315.03.' */
    lojasM2.incluir(req, res);
});
router.put('/lojas/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Altera a loja: { codigo_loja, descricao, ativo }. Inativa, deixa de ser oferecida a novos produtos; os que já a usam não mudam. 490.03, 1014.03 ou 315.03.' */
    lojasM2.alterar(req, res);
});
router.delete('/lojas/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui a loja sem uso. 409 com o que a usa (produtos, grades, serviços padronizados, empresas): o caminho é inativar. 490.04, 1014.03 ou 315.03.' */
    lojasM2.excluir(req, res);
});
router.get('/empresa/:id/vendedores', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Vendedor de cada loja da empresa: { data: [{ id, loja (nome ou código da loja do pedido), vendedor_id, vendedor_nome, vendedor_ativo }], lojas_dos_pedidos: [{ loja, codigo }] }. 1014.01 ou 315.01.' */
    lojasM2.vendedores(req, res);
});
router.put('/empresa/:id/vendedores', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a lista inteira: { vendedores: [{ loja, vendedor_id }] }. O que ficou fora da lista é removido. 422 com a lista dos problemas. 1014.03 ou 315.03.' */
    lojasM2.salvarVendedores(req, res);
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

// Fila de envio à loja (etapas 3 a 5: estoque, preço, nota/fatura, rastreio e cancelamento). Consultar 1014.01/315.01;
// enviar 433.68 (Sincronizar Dados Magento2); excluir 433.70. Só na empresa processada pela web.
router.get('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pendências MAGENTO2 da empresa (pendencias_integracao): situacao (aguardando, com_erro, esgotada, catalogo = serviço padronizado ainda pelo desktop; várias por vírgula), objeto, busca, offset, limit. { total, contagem, data: [{ id, objeto, objeto_nome, id_objeto, descricao, resultado, tentativas, situacao, situacao_nome, data_cadastro, data_integracao, pode_reenviar }] }. 1014.01 ou 315.01.' */
    filaM2.listar(req, res);
});
router.post('/empresa/:id/fila/reenviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora as pendências escolhidas, mesmo as que esgotaram as tentativas: { ids }. 409 se alguma for de serviço padronizado (ainda enviado pelo desktop) ou a empresa for processada pelo desktop. 433.68.' */
    filaM2.reenviar(req, res);
});
router.post('/empresa/:id/fila/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Procura notas, rastreios e cancelamentos ainda não avisados e envia a fila da empresa (como a rotina de cada minuto). 433.68.' */
    filaM2.enviar(req, res);
});
router.post('/empresa/:id/fila/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Põe na fila o estoque e o preço de todos os produtos ligados à loja (a conferência noturna, sob demanda). 433.68.' */
    filaM2.conferir(req, res);
});
router.delete('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui as pendências escolhidas: { ids }, tudo ou nada (404 se alguma não existe mais). Nota, rastreio e cancelamento excluídos ficam marcados como avisados (não voltam à fila). 433.70.' */
    filaM2.excluir(req, res);
});

// Marcação do produto e da grade para a loja, por empresa (Produtos e Grades > Mais ações > Magento 2; tela do desktop
// Produto Magento2). Consultar 1014.01/315.01/433.68; gravar 1014.03/315.03/433.68; enviar agora 433.68.
router.get('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Marcação para o Magento 2 do registro (tipo = produto ou grade; id = código do SAX) em cada empresa com a integração e liberada ao usuário. { tipo, id, descricao, ativo, grade (só produto), pode_alterar, pode_enviar, lojas: [{ id, codigo_loja, descricao, ativo }], empresas: [{ empresa_id, empresa_nome, integracao_ativa (S/N), processado_por (WEB|DESKTOP), integrar (S/N), ativo (S/N), visibilidade (1 = não aparece sozinho, 4 = catálogo e pesquisa), sku (vazio = definido no primeiro envio), lojas: [ids das lojas; vazio = o site da integração], grade_marcada (S/N, só produto: a variação vai com a grade) }] }. 404 tipo ou registro inexistente; 422 código inválido. 1014.01, 315.01 ou 433.68.' */
    vinculosM2.obter(req, res);
});
router.put('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a marcação nas empresas enviadas (as demais ficam como estão): { aplicar_produtos (S/N, só grade: leva o integrar e o ativo aos produtos da grade), empresas: [{ empresa_id, integrar, ativo, visibilidade, sku (até 50), lojas: [ids] }] }. O que não vem fica como está. O registro marcado e alterado entra na fila do cadastro quando a integração está ligada (na_fila: [empresas]). Grava o log de alteração no registro. 422 com a lista dos problemas, inclusive SKU de outro produto ou grade da empresa (usados: [{ empresa, sku, tipo, registro, descricao }]) e loja inativa em marcação nova. 409 sem empresa com a integração. Responde como o GET, com message. 1014.03, 315.03 ou 433.68.' */
    vinculosM2.salvar(req, res);
});
router.post('/vinculos/:tipo/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Enviar agora: põe na fila o cadastro e as fotos do produto (com a grade marcada, se for variação) ou da grade, nas empresas liberadas, com a integração ligada e em que está marcado. { message, empresas: [{ empresa, grade, por (WEB|DESKTOP) }] }. 409 sem empresa marcada. 433.68.' */
    vinculosM2.enviar(req, res);
});

router.post('/produto/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Produtos > Mais ações > Enviar à loja Magento 2: põe na fila o produto (PRODUTO + FOTO_PRODUTO) e, se for variação de grade marcada, a grade (GRADE + FOTO_GRADE), nas empresas ligadas e liberadas ao usuário em que está marcado para a loja. 409 sem empresa marcada. { message, empresas: [{ empresa, grade, por (WEB|DESKTOP) }] }. 433.68.' */
    filaM2.enviarProduto(req, res);
});

module.exports = router;
