const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const wapstore = require('../../controllers/integracao/wapstore');
const pedidosLoja = require('../../controllers/integracao/wapstore_pedidos');
const filaLoja = require('../../controllers/integracao/wapstore_fila');

/* Integração Wapstore: configuração por empresa, ligações do que vem da loja, pedidos lidos, fila de envio e vínculos. Permissão
   1014 - Parâmetros das integrações (ou 315); ações 433.35, 433.36, 433.37 e 433.96. Levantamento e decisões:
   docs/integracao_wapstore/. */

router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração da integração Wapstore da empresa: nenhum segredo volta (só possui_api_key, possui_secret_key e situacao_acesso = sem_acesso, recusado ou valido); setores de estoque, ambiente { chamadas_liberadas, rotina_agendada, cifra_configurada } e contagens. 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    wapstore.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração (campo ausente fica como está): { ativo, processado_por (WEB|DESKTOP; WEB desliga a integração automática do desktop), url, api_key, secret_key (vazias mantêm as atuais; obrigatórias quando o endereço muda), formato_acesso (CORPO|CABECALHO); pedidos: sincronizar_pedidos (AUTOMATICA|MANUAL|DESATIVADA), pedido_fila, limite_pedidos, quantidade_cancelados, status_pedido_id, status_orcamento_id, status_cancelado_id, status_final_id (códigos de /situacoes), consultar_final, status_sax_id, tipo_recebimento_padrao_id, forma_pagamento_padrao_id, vendedor_padrao_id, utilizar_vendedor_padrao, pedido_sem_filial, setor_pedido_id, tabela_preco_pedido_id, frete_cif, frete_zerado, separar_produtos, ipi_incluso, estoque_ao_importar; estoque e preço: integrar_estoque, calculo_estoque, formula_estoque, codigo_estoque, setores_estoque [códigos], integrar_preco, integrar_preco_grade, integrar_preco_kit, tabela_preco_id, tabela_especial_id, conferencia_noturna; cadastro: integrar_produto, integrar_grade, integrar_kit, alterar_produto, integrar_foto, formato_produto (SKU|ID_MAIS_CARACTERISTICA), descricao_produto, fator_peso, caracteristica_*_id; retorno: integrar_nota, enviado_ao_faturar, integrar_reversa }. 422 com a lista dos problemas. Grava o log. 1014.03 ou 315.03.' */
    wapstore.salvar(req, res);
});
router.get('/empresa/:id/ligacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Ligações do que vem da loja com o SAX: { canais (canal → fornecedor intermediador), transportadoras (código do frete → fornecedor), vendedores (código → vendedor), cupons (código → vendedor), pagamentos (forma → tipo de recebimento, com canal opcional) }, cada item { id, chave, alvo, alvo_nome, canal? }. Cupons e pagamentos são da empresa; as outras valem para todas. 1014.01 ou 315.01.' */
    wapstore.ligacoes(req, res);
});
router.put('/empresa/:id/ligacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Troca as listas enviadas (a que não vier fica como está): { canais, transportadoras, vendedores, cupons, pagamentos: [{ chave, alvo, canal? }] }. 422 com repetidos, códigos inválidos ou cadastros que não existem. Grava o log. 1014.03 ou 315.03.' */
    wapstore.salvarLigacoes(req, res);
});
router.get('/empresa/:id/situacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Situações de pedido que existem na loja: { data: [{ id, nome }] }. 409 sem acesso; 502 sem resposta da loja. 1014.01 ou 315.01.' */
    wapstore.situacoes(req, res);
});
router.get('/empresa/:id/categorias', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Categorias da loja, para escolher as do produto e do kit: { data: [{ id, nome, caminho, ativa }], incompleta }. 409 sem acesso; 502 sem resposta da loja. 1014.01 ou 315.01.' */
    wapstore.categorias(req, res);
});
router.get('/empresa/:id/codigos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Conferência do código usado no estoque: codigo_estoque e formato_produto opcionais (o que está na tela, ainda sem gravar). { codigo_estoque, usa_sku, produtos, sem_identificacao, diferentes (enviariam um código que não é o SKU cadastrado), repetidas }. 1014.01 ou 315.01.' */
    wapstore.codigos(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa o acesso (situações e os últimos pedidos) com o gravado da empresa e o digitado na tela: { empresa_id, url?, api_key?, secret_key?, formato_acesso? }. Devolve { ok, etapa, motivo, situacoes, pedidos, vistos { pagamentos, canais, transportadoras, vendedores, cupons }, avisos }. Só consultas; nada é gravado. 409 se o endereço mudou sem as chaves dele. 1014.06 ou 315.03.' */
    wapstore.testar(req, res);
});

router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedidos lidos da loja: offset, limit, ordem, busca (número, cliente, documento, canal, pendência ou pedido do SAX), situacao (P,I,E,G,C), com_pendencia=1, empresa, data_inicial, data_final (data do pedido na loja), avancado, somente_total=1. { total, data: [{ id, empresa, numero, data_pedido, cliente_nome, cliente_documento, valor_total, status_loja, canal_venda, parceiro_canal, forma_pagamento, situacao, situacao_nome, pendencia, tentativas, proxima_tentativa, pedido_id, pedido_situacao, pedido_total, retorno_nome, final_loja, pode_reprocessar, pode_descartar }] }. Só empresas liberadas. 1014.01 ou 315.01.' */
    pedidosLoja.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos pedidos da loja.' */
    pedidosLoja.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Lê de novo na loja e importa: { ids }. Tudo ou nada (409 se algum não pode). 433.36.' */
    pedidosLoja.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Descarta a pendência: { ids }. Com erro ou aguardando vira descartado (não entra no SAX); importado ou cancelado só perde o aviso. Tudo ou nada. 433.37.' */
    pedidosLoja.descartar(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedido da loja: dados da importação, resumo (itens, totais, pagamento, canal, envio, vendedor, entrega), pendências, o pedido do SAX e falta { transportadora, intermediador, vendedor, cupom, produtos: [posições dos itens] } (o que precisa ser ligado para o pedido entrar). 1014.01 ou 315.01.' */
    pedidosLoja.detalhe(req, res);
});
router.post('/pedidos/:id/ligar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Liga o que falta para o pedido entrar: { tipo (transportadora|intermediador|vendedor|cupom|produto), codigo (do cadastro no SAX), posicao (do item, só produto) }. Em seguida reprocessa os pedidos com erro que esperavam a mesma ligação (até 20). { message, codigo, resultados }. 409 se já está ligado; 422 com cadastro inválido; 502 se a ligação foi gravada e a loja não respondeu. 433.36.' */
    pedidosLoja.ligar(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Importa agora os pedidos das situações escolhidas (pela fila da loja ou pela lista, conforme a configuração). { lidos, importados, aprovados, cancelados, com_pendencia, com_erro, sem_mudanca, ignorados, mensagens }. 409 se desligada, processada pelo desktop ou sem importação ligada. 433.36.' */
    pedidosLoja.sincronizar(req, res);
});
router.post('/empresa/:id/situacao_final', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Confere na loja os pedidos do último mês que ainda não chegaram à situação final. { message, consultados, finalizados, erros }. 409 se desligada, processada pelo desktop ou sem a situação final escolhida. 433.96.' */
    pedidosLoja.situacaoFinal(req, res);
});
router.get('/empresa/:id/log', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Log das chamadas à loja: offset, limit, erros=1. 1014.01 ou 315.01.' */
    pedidosLoja.log(req, res);
});

router.get('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pendências WAPSTORE da empresa: situacao (aguardando, com_erro, esgotada, nao_enviado; várias por vírgula), objeto (GRUPO_PRODUTO, SUBGRUPO_PRODUTO, MARCA_PRODUTO, CARACTERISTICA_GRADE, GRADE, PRODUTO, PADRONIZADO, FOTO_*, ESTOQUE_PRODUTO, PRECO_PRODUTO, NOTA_FISCAL, RASTREIO_TRANSPORTADORA, POSTAGEM_REVERSA), busca (código, descrição ou resultado), offset, limit. 1014.01 ou 315.01.' */
    filaLoja.listar(req, res);
});
router.post('/empresa/:id/fila/reenviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora as pendências escolhidas, mesmo as que esgotaram as tentativas: { ids }. Tudo ou nada: 404 se alguma não existe mais, 409 se alguma não é enviada pela integração ou a empresa é processada pelo desktop, 422 sem ids. { message, processadas, enviadas, erros, itens: [{ id, objeto, id_objeto, ok, aguardar, mensagem }] }. 433.35.' */
    filaLoja.reenviar(req, res);
});
router.post('/empresa/:id/fila/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envia agora a fila da empresa (como a rotina de cada minuto). { message, processadas, enviadas, erros, itens }. 409 se desligada ou processada pelo desktop. 433.35.' */
    filaLoja.enviar(req, res);
});
router.post('/empresa/:id/fila/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Põe na fila o estoque e o preço de todos os produtos marcados que já estão na loja (a conferência noturna, sob demanda). { message, estoque, preco }. 409 se desligada ou processada pelo desktop. 433.35.' */
    filaLoja.conferir(req, res);
});
router.delete('/empresa/:id/fila', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui as pendências escolhidas: { ids }, tudo ou nada (404 se alguma não existe mais). Grava o log de alteração de cada uma. 433.37.' */
    filaLoja.excluir(req, res);
});

router.get('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Vínculo do registro com a Wapstore (tipo = produto, grade ou padronizado; id = código do SAX): { integrar, destacar (ativo na loja), wapstore_id, sku, fotos: [{ codigo, seq, descricao, enviar }], empresas: [{ empresa_id, empresa_nome, integracao_ativa, processado_por, reserva (\'\' | RESERVA | RESERVA_PERCENTUAL), saldo_reserva, categorias: [{ id, descricao, principal }] }], usa_reserva, usa_categorias, pode_alterar, pode_enviar }. 1014.01 ou 315.01.' */
    filaLoja.vinculos(req, res);
});
router.put('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava o que veio (campo ausente fica como está): { integrar, destacar, wapstore_id, fotos: [códigos que vão à loja], aplicar_produtos (S/N, só grade: leva integrar e destacar às variações), empresas: [{ empresa_id, reserva, saldo_reserva, categorias: [{ id, descricao, principal }] }] }. 422 com código usado por outro registro, foto de outro cadastro ou categorias sem uma principal. Grava o log no registro. 1014.03, 315.03 ou 433.35.' */
    filaLoja.salvarVinculos(req, res);
});
router.post('/vinculos/:tipo/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Enviar agora: põe na fila o cadastro, as fotos, o estoque e o preço do produto, da grade e das variações marcadas, ou o cadastro e as fotos do kit, em cada empresa liberada com a integração ligada. Empresas processadas pelo desktop recebem a pendência para o desktop enviar. { message, empresas: [{ empresa, cadastro, foto, estoque, preco, por }] }. 409 se não está marcado ou os envios estão desligados. 433.35.' */
    filaLoja.enviarVinculo(req, res);
});

module.exports = router;
