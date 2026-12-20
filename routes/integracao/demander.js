const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const demander = require('../../controllers/integracao/demander');
const pedidosDemander = require('../../controllers/integracao/demander_pedidos');
const prontaEntrega = require('../../controllers/integracao/demander_pronta_entrega');

/* Integração Demander (portal B2B): parâmetros por empresa e pedidos lidos do portal. Permissão 1014 - Parâmetros das
   integrações (ou 315); sincronizar, reprocessar e descartar com 433.94. Levantamento e decisões: docs/integracao_demander/. */

/* Pronta entrega (etapa 4): pedido enviado pela Demander. Público (sem verificarjwt): Basic auth de Parâmetros > Parâmetros
   da API; a empresa vem do /cnpj/<cnpj> da URL. Corpo também em texto (o desktop lia o corpo cru). A cópia no caminho da
   ServiceAPI do desktop (/sax/demander/ws-pronta-entrega) fica em routes/integracao/demander_desktop.js. */
const corpoTexto = express.text({ type: () => true, limit: '20mb' });
router.post('/pronta-entrega', corpoTexto, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = `Pedido enviado pela Demander ("pronta entrega"), como na ServiceAPI do desktop. Endereço: <code>&lt;API&gt;/cnpj/&lt;CNPJ&gt;/integracao/demander/pronta-entrega</code> (também aceito no caminho antigo <code>/sax/demander/ws-pronta-entrega</code>). Autenticação <b>Basic</b> com o usuário e a senha de um parâmetro <b>ativo</b> de Parâmetros &gt; Parâmetros da API; a empresa do pedido é a única com a integração Demander ativa entre as liberadas no parâmetro. Corpo: <code>{ "arquivo": ["16|...", "17|...", "18|..."] }</code> (linhas do arquivo da Demander, sem o cabeçalho). O pedido é importado pelas regras da tela Integrações &gt; Demander (vale com "Quem processa" = SAX desktop ou SAX Web), faturado pela linha de "Faturamento por empresa" e, com "Faturar e transmitir", transmitido antes da resposta. Pedido já importado não entra de novo (o reenvio fatura de novo o que ficou com erro no faturamento). Limite de 30 envios por minuto por parâmetro.`
       #swagger.parameters['body'] = { in: 'body', required: true, schema: { arquivo: ['16|...', '17|...', '18|...'] } }
       #swagger.responses[200] = { description: 'Pedido no SAX. <code>retorno</code>: "NFOK" (com nota) ou "PEDIDO n IMPORTADO E NÃO FATURADO"; <code>xmlnfe</code>: XML da nota autorizada; <code>codclientezada</code>: código do cliente no SAX; <code>mensagem</code>: motivo quando não há nota ou XML.', schema: { retorno: 'NFOK', xmlnfe: '<nfeProc>...</nfeProc>', codclientezada: 123, mensagem: '' } }
       #swagger.responses[401] = { description: 'Usuário ou senha ausentes, inválidos, de parâmetro inativo ou vencido ({ retorno, mensagem }).' }
       #swagger.responses[403] = { description: 'IP não liberado no parâmetro da API.' }
       #swagger.responses[422] = { description: 'Arquivo inválido, empresa não definida (nenhuma ou mais de uma com a integração ativa) ou pedido que não entrou no SAX ({ retorno: "pedido n não encontrado/integrado", mensagem: pendência }).' }
       #swagger.responses[429] = { description: 'Limite de envios por minuto ou de tentativas de login (header Retry-After).' } */
    prontaEntrega.receber(req, res);
});

router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Parâmetros da integração Demander da empresa (o token nunca volta: só possui_token), tipos de pedido × status, faturamento por empresa, ambiente (chamadas liberadas, rotina agendada, chave de criptografia), contagens e pronta_entrega (parâmetros da API que podem enviar pedidos para a empresa: id, descricao, usuario, empresas_ativas; ultimo_recebimento: data, status, resumo; pedidos_recebidos). 404 com a empresa não liberada. 1014.01 ou 315.01.' */
    demander.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava os parâmetros: { ativo, processado_por (WEB|DESKTOP; WEB desliga a integração automática do desktop), automatica_desktop (S/N, só com o desktop processando), url, token (vazio mantém o atual), ultima_leitura (aaaa-mm-dd hh:nn:ss), importar_orcamentos, importar_pedidos, orcamento_para_pedido, pedido_para_cancelado, separar_automaticamente, transportadora_do_cliente, aviso_faturamento (S/N), status_orcamento_demander, status_pedido_demander (códigos de status na Demander), centro_custo_id, status_pedido_id, setor_estoque_id, tabela_preco_padrao_id, tipo_pedido_padrao_id, observacao_interna, observacao_cliente, observacao_integracao (OBSERVACAO_1|OBSERVACAO_2|COMPLEMENTO|NAO_IMPORTAR), tipos_pedido [{ tipo_pedido_id, status_id }] (troca a lista), faturamentos [{ empresa_id, faturar (FATURAR|FATURAR_TRANSMITIR; FATURAR_RECEBER, gravado pelo desktop, vale como FATURAR), transacao_id, serie_id, plano_financeiro_id }] (troca a lista) }. Ativa exige url e token; ativa e processada pela WEB exige setor de estoque e os códigos de status das opções marcadas. 422 com a lista dos campos; 409 sem a chave de criptografia no servidor. 1014.03 ou 315.03.' */
    demander.salvar(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa o acesso lendo o arquivo dos pedidos alterados na última hora, sem importar: { empresa_id, url?, token? } (vazios usam os gravados). Gasta a leitura da janela da Demander (2 chamadas a cada 5 minutos): 429 com esperar_segundos quando não há espaço. { ok, message, pedidos, clientes, data_arquivo }. 1014.06 ou 315.03.' */
    demander.testar(req, res);
});

// Pedidos lidos do portal: acompanhamento e ações. Consultar 1014.01/315.01; sincronizar, reprocessar e descartar 433.94.
// Visibilidade pelas empresas liberadas ao usuário.
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedidos lidos da Demander: offset, limit, ordem, busca, situacao (AGUARDANDO, IMPORTADO, COM_ERRO, DESCARTADO, CANCELADO; várias por vírgula), origem (LEITURA, PRONTA_ENTREGA), com_pendencia=1, empresa, data_inicial, data_final (data do pedido na Demander), avancado, somente_total=1. { total, data }. 422 com filtro avançado inválido. 1014.01 ou 315.01.' */
    pedidosDemander.listar(req, res);
});
router.get('/pedidos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos pedidos da Demander.' */
    pedidosDemander.filtros(req, res);
});
router.post('/pedidos/reprocessar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Processa de novo as linhas guardadas do arquivo, sem chamar a Demander: { ids }. Tudo ou nada (409 se algum não pode ou a empresa é processada pelo desktop; 404 se algum não existe ou é de empresa não liberada). 433.94.' */
    pedidosDemander.reprocessar(req, res);
});
router.post('/pedidos/descartar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Descarta a pendência: { ids }. Com erro/aguardando vira descartado (não entra no SAX); importado só perde o aviso. Tudo ou nada. 433.94.' */
    pedidosDemander.descartar(req, res);
});
router.post('/pedidos/:id/faturar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Fatura agora o pedido do SAX gerado pela integração, pela linha da empresa em "Faturamento por empresa" (transação, série e plano), pelo serviço único de faturamento (saldo inteiro, conferência de crédito sem liberar). Com "Faturar e transmitir", transmite a NF-e/NFC-e pelo mesmo caminho do Gerenciador de faturamentos. 200 { resultado: faturado | transmitido | transmissao_pendente, nota_id, numero, serie, avisos, mensagem }; 422 { resultado: erro_faturamento | erro_transmissao, mensagem } (o erro fica gravado no pedido); 409 sem pedido aprovado no SAX, já faturado ou empresa sem linha de faturamento; 404 pedido de empresa não liberada. 019.16.' */
    pedidosDemander.faturar(req, res);
});
router.post('/pedidos/:id/transmitir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Transmite a nota que a integração gerou para o pedido (SysNF quando a empresa está habilitada; senão o serviço do desktop). Nota pendente na SEFAZ não é reenviada (409). 200 { resultado: transmitido | transmissao_pendente, mensagem }; 422 { resultado: erro_transmissao, mensagem }. 033.20.' */
    pedidosDemander.transmitir(req, res);
});
router.get('/pedidos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Pedido da Demander: dados da importação, resumo do arquivo (itens, totais, cliente, observações), pendências e o pedido do SAX. 1014.01 ou 315.01.' */
    pedidosDemander.detalhe(req, res);
});
router.post('/empresa/:id/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Lê agora a Demander (pedidos alterados desde a última leitura) e importa; repete os com erro. 409 se desligada ou processada pelo desktop; 429 com esperar_segundos no limite da Demander (2 chamadas a cada 5 minutos); 502 se a Demander falhar. 433.94.' */
    pedidosDemander.sincronizar(req, res);
});
router.get('/empresa/:id/log', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Log das chamadas à Demander: offset, limit, erros=1. 1014.01 ou 315.01.' */
    pedidosDemander.log(req, res);
});

module.exports = router;
