var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var link = require("../../controllers/financeiro/link_pagamento");
var gerar = require("../../controllers/financeiro/link_pagamento_gerar");

/* GET links de pagamento */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os links de pagamento (XKEY Pagamentos, PIX Sicredi e BB Pay) gerados pelo contas a receber ou por orçamento/pedido, dos mais recentes para os mais antigos, com <code>contagem</code> por situação (mesmos filtros, sem a situação). Só as empresas liberadas para o usuário. Exige a permissão 1027.01 (Links de pagamento > Consultar); sem ela responde 403 com o caminho.<br><br>
        <b>Exemplo</b>: <code>GET /link_pagamento?data_inicial=2026-10-01&data_final=2026-10-31&situacao=WAITING</code>` */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Criados a partir desta data (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Criados até esta data (AAAA-MM-DD).' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'WAITING (aguardando), SUCCESS (pago) ou CANCELED (cancelado); vazio para todas.' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código do título ou do orçamento, parte do documento, do nome do cliente, da descrição ou do identificador do link.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'pix (PIX Sicredi), gateway (XKEY Pagamentos) ou bbpay (BB Pay).' } */
    /* #swagger.parameters['liquidacao'] = { in: 'query', type: 'string', description: 'liquidado, pendente, erro, cancelado, sem_titulo ou agrupado (só links pagos).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /link_pagamento/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid escolhidas pelo usuário.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;criado_em&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    link.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado da listagem de links de pagamento.` */
    link.filtros(req, res);
});

/* GET empresas em que o link pode ser gerado (antes de /:id) */
router.get('/ativa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário em que dá para gerar link de pagamento: <code>{ ativa, titulos: [empresas], vendas: [empresas] }</code> (XKEY Pagamentos ou BB Pay ligado, ou tipo de recebimento com PIX Sicredi; em <code>vendas</code>, só as que têm o tipo de recebimento do crédito de orçamento). As telas mostram o item "Link de pagamento" só nessas empresas.` */
    gerar.ativa(req, res);
});

/* GET detalhe */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Detalhe do link: dados, texto do link (URL ou Pix Copia e Cola), título vinculado ou orçamento com produtos e serviços, composição do agrupamento, títulos do mesmo agrupamento, cobrança Pix, situação da liquidação e o que a tela pode fazer (<code>pode</code>). Exige 1027.01; empresa não liberada: 404.` */
    link.read(req, res);
});

/* POST atualizar situação (e efetivar quando pago) */
router.post('/:id/atualizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Consulta a situação do link no XKEY Pagamentos, no PIX Sicredi ou no BB Pay e grava no link; link pago e ainda não liquidado é efetivado na hora (baixa do título, agrupamento/desmembramento ou título do orçamento), como o SAX desktop. A resposta traz <code>situacao</code>, <code>efetivacao</code> (com <code>pendencia</code> = <code>cartao</code> ou <code>dados_novos</code> quando falta uma escolha do usuário, ou <code>erro</code>) e o <code>link</code> atualizado. Exige 1027.02 (Atualizar situação e efetivar).` */
    link.atualizar(req, res);
});

/* POST efetivar */
router.post('/:id/efetivar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Efetiva o link pago (de novo, depois de uma falha ou de uma pendência). Exige 1027.02; informar o cartão exige também 1027.06. Erros de regra: 409/422 com a mensagem.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { cartao: { conta: 3, item: 2 }, dados_novos: { tipo_recebimento: 5, plano: 120, centro: 0, projeto: 0, atividade: 0, competencia: '11/2026' } } } */
    link.efetivar(req, res);
});

/* POST enviar pelo WhatsApp */
router.post('/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Envia o link ao celular do cliente pelo XKEYchat da empresa do link: o texto da carta de cobrança escolhida na integração XKEY Pagamentos ou BB Pay (link de título) ou só a URL ou o Pix Copia e Cola. <code>telefone</code> no corpo vale no lugar do celular do cadastro. Grava o histórico de cobrança do título. Só link aguardando pagamento. Exige 1027.03 (Enviar ao cliente).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { telefone: '(47) 99999-0000' } } */
    link.enviar(req, res);
});

/* DELETE */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários links (códigos separados por vírgula), tudo ou nada: link pago não é excluído e o link aguardando é conferido antes no gateway/Sicredi; 409 com <code>impedem</code> quando algum não pode. O link continua existindo no gateway. Exige 1027.04 (Excluir).` */
    link.delete(req, res);
});

module.exports = router;
