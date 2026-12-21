const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const plug4market = require('../../controllers/integracao/plug4market');
const pedidosP4m = require('../../controllers/integracao/plug4market_pedidos');
const filaP4m = require('../../controllers/integracao/plug4market_fila');
const catalogoP4m = require('../../controllers/integracao/plug4market_catalogo');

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

// Etapa 6a: Mais ações > Xkey Marketplace dos cadastros (consultar 1014.01/315.01; gravar 1014.03/315.03/433.74; enviar 433.74)
router.get('/catalogo/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Anúncios da Xkey Marketplace do registro (tipo = produto, grade ou padronizado; id = código do SAX) em cada empresa com a integração e liberada ao usuário: { tipo, id, descricao, descricao_ecommerce, ativo, grade (só produto), tipos_saldo, canais (canais de venda cadastrados), fotos (produto e padronizado: [{ codigo, seq, descricao, enviar S/N }]; grade: null), pode_alterar, pode_enviar, empresas: [{ empresa_id, empresa_nome, integracao_ativa, processado_por, tabela_padrao_id, tabela_padrao_nome, canais_padrao [ids], sku_sugerido, configurado, anuncios: [{ id, sku, descricao, tabela_preco_id, tabela_preco_nome, prazo_adicional, saldo_fixo, tipo_saldo (SALDO_REAL|DISPONIVEL|RESERVA|RESERVA_PERCENTUAL), ativo, ativo_painel, canais: [{ id, canal_id, canal_nome, canal_codigo, tipo_listagem, canal_ativo, tabela_preco_id, tabela_preco_nome, anuncio_ml }] }] }] }. 404 tipo ou registro inexistente. 1014.01 ou 315.01.' */
    catalogoP4m.anuncios(req, res);
});
router.put('/catalogo/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava os anúncios nas empresas enviadas (as demais ficam como estão): { empresas: [{ empresa_id, anuncios: [{ id? (anúncio existente), sku (vazio = a integração gera), descricao, tabela_preco_id, prazo_adicional (0 a 999), saldo_fixo, tipo_saldo, ativo S/N, ativo_painel S/N, canais: [{ id?, canal_id, tabela_preco_id (obrigatória), anuncio_ml (só produto e padronizado) }] }] }], fotos?: [{ codigo, enviar S/N }] }. Anúncio que não vem é excluído (com os canais); os demais são atualizados pelo ID. Numa transação, com o log de alteração no registro. 422 com a lista: empresa sem a integração ou não liberada, SKU repetido/longo/inválido, canal ou tabela inexistente, canal repetido, anúncio de outro registro, e SKU já usado por outro registro na mesma empresa (usados). 409 sem empresa com a integração. Responde como o GET, com message. 1014.03, 315.03 ou 433.74.' */
    catalogoP4m.salvarAnuncios(req, res);
});
router.post('/catalogo/:tipo/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Enviar agora: põe na fila produto, anúncio e fotos (grade: cada produto ativo dela; padronizado: padronizado, anúncio e fotos) nas empresas liberadas com a integração ligada e anúncio ativo. Empresas processadas pelo SAX desktop: ele envia nos próximos minutos. Empresas processadas pelo SAX Web (etapa 6b): até 30 pendências são enviadas na hora (o resultado vem em envio: { enviadas, erros, aguardando, itens: [{ objeto, id_objeto, empresa, ok, aguardar, mensagem }] }; envio null quando ficam para a próxima rodada da fila). { message, pendencias, empresas, empresas_web, envio }. 409 sem anúncio ativo, sem empresa ligada ou grade sem produto ativo. 433.74.' */
    catalogoP4m.enviar(req, res);
});
// Etapa 6c: buscar canais na Xkey Marketplace pelo SKU (por anúncio, sem gravar) e em massa por empresa (gravando)
router.post('/catalogo/:tipo/:id/canais/buscar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Buscar canais de um anúncio (botão "Anúncios/Canais" do desktop): lê o SKU na Xkey Marketplace (GET /products/{sku}) e devolve os canais enviados no corpo acrescidos dos que a loja já tem, sem gravar (a tela mostra e o usuário grava). Corpo: { empresa_id, sku, canais: [{ id?, canal_id, tabela_preco_id, anuncio_ml }] }. Canal da loja (salesChannels, menos o 7) vira o canal de venda ativo de mesmo código, com a tabela padrão da integração; cada anúncio do Mercado Livre (mercadoLivreAds) preenche o canal do Mercado Livre do mesmo tipo de listagem sem código ou inclui o canal ativo desse tipo. Resposta: { message, alterado, empresa_id, sku, canais (formato do GET /catalogo), incluidos, atualizados, avisos }. 404 quando o SKU não está na loja; 502 com a mensagem da loja; 422 sem empresa ou SKU. 1014.03, 315.03 ou 433.74.' */
    catalogoP4m.buscarCanais(req, res);
});
router.post('/empresa/:id/canais/buscar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Atualizar canais dos produtos (em massa, por empresa): para cada anúncio de produto e de padronizado com SKU, lê o SKU na Xkey Marketplace e grava os canais que faltam (só acrescenta; mesmas regras do buscar por anúncio), com o log de alteração de cada registro alterado. Corpo: { tabela_preco_id (obrigatória: tabela dos canais incluídos), canal_id? (canal de venda do SAX: busca só esse canal) }. Até 20 anúncios responde com o resultado { message, total, consultados, anuncios_alterados, canais_incluidos, anuncios_ml, nao_encontrados, erros, avisos }; acima disso responde 202 { message, total, notificacao_id, segundo_plano } e avisa no sino ao terminar. 409 se já estiver rodando para a empresa. 1014.03, 315.03 ou 433.74.' */
    catalogoP4m.buscarCanaisEmMassa(req, res);
});
router.get('/categorias/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Categorias da Xkey Marketplace do grupo ou subgrupo (tipo = grupo ou subgrupo; o subgrupo pelo ID): { tipo, id, descricao, ativo, principal (categoria principal, para todas as empresas), pode_alterar, empresas: [{ empresa_id, empresa_nome, integracao_ativa, processado_por, categorias: [{ id, alternative_id, descricao }] }] }. 1014.01 ou 315.01.' */
    catalogoP4m.categorias(req, res);
});
router.put('/categorias/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava { principal? (código da categoria principal; vazio limpa), empresas: [{ empresa_id, categorias: [alternative_id] }] }: troca as categorias personalizadas de cada empresa enviada. Só categorias do último nível que estão na árvore da loja em cache (GET /empresa/:id/categorias-loja). 422 com a lista. Log de alteração no grupo/subgrupo. 1014.03, 315.03 ou 433.74.' */
    catalogoP4m.salvarCategorias(req, res);
});
router.get('/empresa/:id/categorias-loja', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Árvore de categorias personalizadas da loja na Xkey Marketplace (cache da empresa): { empresa_id, atualizada, categorias: [{ id, parent (vazio = raiz), alternative_id, texto, filhos S/N }] }. atualizar=1 lê de novo na Xkey Marketplace (GET /custom-categories e os filhos) e troca o cache (1014.03, 315.03 ou 433.74; 502 com a mensagem da loja). Sem atualizar: 1014.01 ou 315.01.' */
    catalogoP4m.categoriasLoja(req, res);
});
router.get('/caracteristica/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Característica de grade na Xkey Marketplace: { id, descricao, campo (COR|TAMANHO|VOLTAGEM|SABOR|GENERO|CAMPO_EXTRA ou vazio: em que campo da variação o valor vai), campos, tipos_atributo, itens: [{ item, valor, valor_reduzido }], pode_alterar, empresas: [{ empresa_id, empresa_nome, integracao_ativa, processado_por, codigos: [{ item, codigo }] }] }. 1014.01 ou 315.01.' */
    catalogoP4m.caracteristica(req, res);
});
router.put('/caracteristica/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava { campo? (vazio = não vai à variação), empresas: [{ empresa_id, codigos: [{ item, codigo }] }] }: troca os códigos de cada empresa enviada (código vazio sai). 422 com a lista (valor de outra característica, repetido, código longo). Log de alteração na característica. 1014.03, 315.03 ou 433.74.' */
    catalogoP4m.salvarCaracteristica(req, res);
});
router.get('/empresa/:id/atributos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Atributos da loja na Xkey Marketplace de um tipo (tipo = COR, TAMANHO, SABOR, VOLTAGEM, POTENCIA ou MODELO; GET /attributes?type=N), para associar aos valores da característica: { empresa_id, tipo, atributos: [{ id, valor }] }. 502 com a mensagem da loja. 1014.03, 315.03 ou 433.74.' */
    catalogoP4m.atributos(req, res);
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
