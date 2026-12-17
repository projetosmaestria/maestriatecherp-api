const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const lojaintegrada = require('../../controllers/integracao/lojaintegrada');
const pedidosLI = require('../../controllers/integracao/lojaintegrada_pedidos');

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
       #swagger.description = 'Grava a configuração: { ativo, processado_por (WEB|DESKTOP; WEB desliga a automação do desktop), url (vazio = api.awsli.com.br), chave_api, chave_aplicacao (vazias mantêm as atuais), tipo_recebimento_padrao_id, forma_pagamento_padrao_id; pedidos: importar_pagos, pagos_como (PEDIDO|ORCAMENTO), importar_aguardando, importar_em_analise, cancelar_no_sax (S/N), tabela_preco_pedido_id, vendedor_padrao_id, setor_pedido_id, transportadora_padrao_id, frete_pedido (C|F|T|R|D|S), transportadora_por_estado (S/N), ultima_leitura_pedidos, vendedores_cupom [{ cupom, vendedor }] (troca a lista); estoque: integrar_estoque, calculo_estoque (ESTOQUE_ATUAL|ESTOQUE_REAL|ESTOQUE_CUSTOMIZADO), formula_estoque, setores_estoque [códigos] (troca a lista); preço: integrar_preco, tabela_preco_produto_id, enviar_custo; retorno: enviar_nota, situacao_faturado, enviado_ao_faturar, enviar_rastreio, enviar_cancelamento, conferencia_noturna (S/N) }. 422 com a lista dos campos. 1014.03 ou 315.03.' */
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

module.exports = router;
