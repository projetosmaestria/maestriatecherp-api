const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const tray = require('../../controllers/integracao/tray');
const pedidosLoja = require('../../controllers/integracao/tray_pedidos');
const filaLoja = require('../../controllers/integracao/tray_fila');

/* Integração Tray: configuração por empresa, acesso à loja, de-para das formas de pagamento, ligações com fornecedores,
   pedidos lidos da loja, fila de envio e vínculos. Permissão 1014 - Parâmetros das integrações (ou 315); ações 433.77 a
   433.79. Levantamento e decisões: docs/integracao_tray/. */

// Pública: a loja baixa a foto por este endereço (o nome leva o resumo do conteúdo; sem ele, 404)
router.get('/foto/:arquivo', async (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Foto de produto ou de grade para a loja baixar, em JPG (até 2000 px e 350 KB): p<código da foto>-<resumo>.jpg ou g<código>-<resumo>.jpg, o endereço que a própria integração envia. Sem login. 404 com outro nome ou quando a foto mudou.' */
    try {
        const foto = await require('../../services/integracao/tray/fotos').arquivo(req.params.arquivo);
        if (!foto) return res.status(404).json({ message: 'Foto não encontrada.' });
        res.set('Cache-Control', 'public, max-age=86400').type('jpg').send(foto.buffer);
    } catch (erro) {
        console.error('Erro em tray.foto:', erro.message);
        res.status(404).json({ message: 'Foto não encontrada.' });
    }
});
router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração da integração Tray da empresa: nenhum segredo volta (só situacao_acesso = sem_acesso, vencido ou valido, acesso_renova_ate e possui_ftp_senha); setores de estoque, ambiente { chamadas_liberadas, rotina_agendada, cifra_configurada, aplicativo_configurado } e contagens. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    tray.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração (campo ausente fica como está): { ativo, processado_por (WEB|DESKTOP; WEB desliga a integração automática do desktop; voltar para DESKTOP apaga o acesso da web), url; pedidos: sincronizar_pedidos, status_pedido [situações da loja], sincronizar_orcamentos, status_orcamento [situações], verificar_cancelados, tipo_recebimento_padrao_id, forma_pagamento_padrao_id, vendedor_padrao_id, filial_padrao_id, tipo_pedido_id, setor_pedido_id, frete_pedido (C|F|T|R|D|S), separar_produtos, estoque_ao_importar, vinculo_sku (CODIGO|IDENTIFICACAO_1|IDENTIFICACAO_2), status_enviado_id, enviado_ao_faturar; compra: gerar_compra, filial_compra (FILIAL_PEDIDO_VENDA|FILIAL_SETOR_ESTOQUE), comprador_compra_id; estoque: integrar_estoque, calculo_estoque (ESTOQUE_ATUAL|ESTOQUE_REAL|ESTOQUE_CUSTOMIZADO), formula_estoque, setores_estoque [códigos] (troca a lista); preço: integrar_preco, tabela_preco_produto_id; conferencia_noturna; produto: integrar_produto, integrar_descricao, integrar_foto, fator_peso, caracteristica_largura_id, caracteristica_altura_id, caracteristica_comprimento_id; fotos: ftp_servidor, ftp_usuario, ftp_senha (vazia mantém), ftp_seguro, ftp_url_imagens }. Opções S/N. 422 com a lista dos campos. 1014.03 ou 315.03.' */
    tray.salvar(req, res);
});
router.post('/empresa/:id/autorizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Autoriza o acesso à loja: { codigo } (gerado no painel da Tray; vale poucos minutos e uma vez). O acesso fica cifrado e é renovado sozinho. 409 se a empresa é processada pelo desktop, sem endereço da loja, código recusado ou servidor sem a chave do aplicativo; 502 sem resposta da loja. 1014.03 ou 315.03.' */
    tray.autorizar(req, res);
});
router.get('/empresa/:id/situacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Situações de pedido que existem na loja, para escolher as que viram pedido, orçamento e enviado: { data: [{ id, nome, tipo }] }. 409 sem acesso; 502 sem resposta da loja. 1014.01 ou 315.01.' */
    tray.situacoes(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa o acesso (situações e a primeira página de pedidos e, com FTP informado, a entrada nele) com o gravado da empresa e o digitado na tela: { empresa_id, url?, ftp_servidor?, ftp_usuario?, ftp_senha?, ftp_seguro?, ftp_url_imagens? }. Devolve { ok, etapa, motivo, situacoes, pedidos, formas_pagamento, canais, transportadoras, ftp, avisos }. Só consultas. 409 se o endereço da loja mudou e não foi gravado. 1014.06 ou 315.03.' */
    tray.testar(req, res);
});
router.get('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Ligação da forma de pagamento da loja com o tipo de recebimento e a forma de pagamento do SAX, o tipo padrão e as formas vistas nos pedidos sem ligação. 1014.01 ou 315.01.' */
    tray.pagamentos(req, res);
});
router.put('/empresa/:id/pagamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a lista inteira: { formas: [{ forma (nome na loja), descricao, tipo_recebimento_id, forma_pagamento_id? }], tipo_recebimento_padrao_id? }. Formas fora da lista são removidas. 422 com a lista dos problemas. 1014.03 ou 315.03.' */
    tray.salvarPagamentos(req, res);
});
router.get('/canais', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Canais de venda da loja ligados ao fornecedor intermediador e formas de entrega ligadas à transportadora (uma transportadora pode ter várias). Valem para todas as empresas. { canais: [{ id, canal, fornecedor, fornecedor_nome }], envios: [{ id, forma_envio, fornecedor, fornecedor_nome }] }. 1014.01 ou 315.01.' */
    tray.canais(req, res);
});
router.put('/canais', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava as listas inteiras (a que não vier fica como está): { canais: [{ canal, fornecedor }], envios: [{ forma_envio, fornecedor (transportadora) }] }. Canal ou forma repetida e fornecedor inexistente voltam 422 com a lista. Grava o log no fornecedor. 1014.03 ou 315.03.' */
    tray.salvarCanais(req, res);
});

// Pedidos lidos da loja: acompanhamento e ações. Consultar 1014.01/315.01; sincronizar e reprocessar 433.78;
// descartar pendência 433.79. Visibilidade pelas empresas liberadas ao usuário.
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedidos lidos da loja: offset, limit, ordem, busca (número, número no marketplace, cliente, documento, canal, pendência ou pedido do SAX), situacao (P,I,E,G,C), com_pendencia=1, compra_erro=1, empresa, data_inicial, data_final (data do pedido na loja), avancado, somente_total=1. { total, data: [{ id, empresa, numero, numero_marketplace, data_pedido, cliente_nome, cliente_documento, valor_total, status_loja, canal_venda, forma_pagamento, situacao, pendencia, tentativas, pedido_id, pedido_situacao, pedido_total, compra_situacao, compra_mensagem, pode_reprocessar, pode_descartar, pode_gerar_compra }] }. 1014.01 ou 315.01.' */
    pedidosLoja.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos pedidos da loja.' */
    pedidosLoja.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Lê de novo na loja e importa: { ids }. Tudo ou nada (409 se algum não pode). 433.78.' */
    pedidosLoja.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Descarta a pendência: { ids }. Com erro ou aguardando vira descartado (não entra no SAX); importado ou cancelado só perde o aviso. Tudo ou nada. 433.79.' */
    pedidosLoja.descartar(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedido da loja: dados da importação, resumo (itens, totais, pagamento, canal, envio, entrega), pendências, o pedido do SAX, o pedido de compra automático e falta { transportadora, intermediador, produtos: [posições dos itens] } (o que precisa ser ligado para o pedido entrar). 1014.01 ou 315.01.' */
    pedidosLoja.detalhe(req, res);
});
router.post('/pedidos/:id/ligar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Liga o que falta para o pedido entrar: { tipo (transportadora|intermediador), fornecedor } ou { tipo: produto, posicao (do item, a partir de 1), produto (código do SAX) }. A transportadora e o intermediador valem para todas as empresas; o produto, para a empresa do pedido (o código sai de outro produto que o tenha). Em seguida reprocessa os pedidos com erro que esperavam a mesma ligação (até 20). { message, codigo, resultados: [{ id, numero, resultado, pedido_id, pendencia }] }. 404 pedido inexistente ou de empresa não liberada; 409 se já está no SAX ou não falta a ligação; 422 com os problemas. 433.78.' */
    pedidosLoja.ligar(req, res);
});
router.post('/pedidos/:id/compra', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Tenta de novo os pedidos de compra automáticos que falharam (um por fornecedor; os que já existem não se repetem). { message, situacao, pedidos: [códigos], erros }. 409 com o motivo quando continua falhando ou quando não há erro. 433.78.' */
    pedidosLoja.gerarCompra(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Importa agora os pedidos das situações escolhidas (os que já entraram sem mudança são pulados; os com erro tentam de novo). { lidos, importados, aprovados, cancelados, com_pendencia, com_erro, sem_mudanca, ignorados, mensagens }. 409 se desligada, processada pelo desktop ou sem importação ligada. 433.78.' */
    pedidosLoja.sincronizar(req, res);
});
router.get('/empresa/:id/log', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Log das chamadas à loja: offset, limit, erros=1. 1014.01 ou 315.01.' */
    pedidosLoja.log(req, res);
});

// Fila de envio à loja (cadastro, fotos, estoque, preço, nota e rastreio). Consultar 1014.01/315.01;
// enviar 433.77 (Integrar Objetos Tray); excluir 433.79. Só na empresa processada pela web.
router.get('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pendências TRAY da empresa: situacao (aguardando, com_erro, esgotada, nao_enviado = objeto que a integração não envia; várias por vírgula), objeto (GRUPO_PRODUTO, SUBGRUPO_PRODUTO, GRADE, FOTO_GRADE, PRODUTO, FOTO_PRODUTO, ESTOQUE_PRODUTO, PRECO_PRODUTO, ESTOQUE_PADRONIZADO, PRECO_PADRONIZADO, NOTA_FISCAL, RASTREIO_TRANSPORTADORA), busca (código, produto, descrição ou resultado), offset, limit. { total, contagem: { total, aguardando, com_erro, esgotada, nao_enviado }, data: [{ id, objeto, objeto_nome, id_objeto, produto_id, descricao, resultado, tentativas, situacao, situacao_nome, data_cadastro, data_integracao, pode_reenviar }] }. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    filaLoja.listar(req, res);
});
router.post('/empresa/:id/fila/reenviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora as pendências escolhidas, mesmo as que esgotaram as tentativas: { ids }. Tudo ou nada: 404 se alguma não existe mais, 409 se alguma for de objeto que a integração não envia ou a empresa for processada pelo desktop, 422 sem ids. { message, processadas, enviadas, erros, itens: [{ id, objeto, id_objeto, ok, aguardar, mensagem }] }. 433.77.' */
    filaLoja.reenviar(req, res);
});
router.post('/empresa/:id/fila/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora a fila da empresa (como a rotina de cada minuto). { message, processadas, enviadas, erros, itens }. 409 se desligada ou processada pelo desktop. 433.77.' */
    filaLoja.enviar(req, res);
});
router.post('/empresa/:id/fila/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Põe na fila o estoque e o preço de todos os produtos e kits ligados à loja na empresa (a conferência noturna, sob demanda). { message, estoque, preco }. 409 se desligada ou processada pelo desktop. 433.77.' */
    filaLoja.conferir(req, res);
});
router.delete('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui as pendências escolhidas: { ids }, tudo ou nada (404 se alguma não existe mais). Grava o log de alteração de cada uma. 433.79.' */
    filaLoja.excluir(req, res);
});

// Vínculo de produto, grade e kit com a loja, por empresa (Mais ações > Tray; tela do desktop Produto Tray). Consultar 1014.01/315.01; gravar 1014.03/315.03 ou 433.77; enviar agora 433.77.
router.get('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Vínculo com a Tray do registro (tipo = produto, grade ou padronizado; id = código do SAX) em cada empresa com a integração e liberada ao usuário. { tipo, id, descricao, ativo, grade (só produto), pode_alterar, pode_enviar, empresas: [{ empresa_id, empresa_nome, integracao_ativa (S/N), processado_por (WEB|DESKTOP), integrar (S/N), ativo (S/N: disponível na loja), tipo_identificador (TRAY_ID|SKU|REFERENCIA|VARIACAO_ID), agrupador (código do produto pai na loja), saldo (CALCULADO|FIXO), valor_fixo, margem, codigos: [códigos na loja] }] }. 404 tipo ou registro inexistente; 422 código inválido. 1014.01 ou 315.01.' */
    filaLoja.vinculos(req, res);
});
router.put('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava o vínculo nas empresas enviadas (as demais ficam como estão): { aplicar_produtos (S/N, só grade: leva o integrar e o ativo às variações), empresas: [{ empresa_id, integrar, ativo, tipo_identificador, agrupador, saldo, valor_fixo, margem, codigos: [até 50 números] }] }. Troca a lista de códigos de cada empresa enviada, numa transação, e grava o log de alteração no registro. 422 com a lista dos problemas, inclusive código novo já usado por outro registro na mesma empresa (usados: [{ empresa, codigo, tipo, registro, descricao }]). 409 sem empresa com a integração. Responde como o GET, com message. 1014.03, 315.03 ou 433.77.' */
    filaLoja.salvarVinculos(req, res);
});
router.post('/vinculos/:tipo/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Enviar agora: põe na fila o cadastro, as fotos, o estoque e o preço do produto (tipo produto), da grade e das variações marcadas (tipo grade) ou o estoque e o preço do kit (tipo padronizado) em cada empresa liberada, com a integração ligada e em que o registro está marcado. Empresas processadas pelo desktop recebem a pendência para o desktop enviar. { message, empresas: [{ empresa, produtos, cadastro, foto, estoque, preco, por (WEB|DESKTOP) }] }. 409 sem empresa marcada. 433.77.' */
    filaLoja.enviarVinculo(req, res);
});

module.exports = router;
