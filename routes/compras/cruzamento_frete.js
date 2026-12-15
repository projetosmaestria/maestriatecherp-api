var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var cruzamentoFrete = require('../../controllers/compras/cruzamento_frete');

/* Compras > Arquivos transportadora > Relatório cruzamento de frete (486.04; desktop u_relatorioCruzamentoFrete.pas).
   Só leitura: consulta em services/compras/cruzamento_frete.js. */

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas ativas liberadas ao usuário e o limite de notas por lista (incluídas ou selecionadas). Exige 486.04.` */
    cruzamentoFrete.opcoes(req, res);
});

router.get('/nota/:codigo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Nota avulsa para incluir no relatório (botão Incluir nota, como no desktop): frete da nota, do pedido, da API e do CT-e que a referenciou. Entra mesmo cancelada ou rejeitada, com <code>cancelada: true</code> e o <code>aviso</code>. 404 quando não existe, não tem frete ou é de empresa não liberada; 422 sem código. Exige 486.04.` */
    /* #swagger.parameters['codigo'] = { in: 'path', type: 'string', required: true, description: 'Código da nota (cad_nf.CODIGO; aceita o código codificado das buscas)' } */
    cruzamentoFrete.nota(req, res);
});

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Relatório cruzamento de frete, como o do desktop: notas emitidas no período com algum frete (na nota, no pedido ou calculado pela API), sem as canceladas ou rejeitadas, com o frete da nota, o frete da API e o frete do CT-e que referenciou a nota (o mais recente). Mais recentes primeiro. <code>totais</code> traz a quantidade de notas e a soma de cada frete do filtro inteiro. Só empresas liberadas (403 na empresa não liberada); 422 sem o período ou com a data inicial depois da final. Exige 486.04.` */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Emissão a partir de (AAAA-MM-DD); obrigatória sem notas' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Emissão até (AAAA-MM-DD); obrigatória sem notas' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa (filial liberada); vazio = todas as liberadas' } */
    /* #swagger.parameters['transportadora'] = { in: 'query', type: 'string', description: 'Código da transportadora (cad_forn)' } */
    /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Código do vendedor da nota (VEND1)' } */
    /* #swagger.parameters['incluir'] = { in: 'query', type: 'string', description: 'Códigos de notas avulsas, separados por vírgula: entram além do filtro, mesmo canceladas' } */
    /* #swagger.parameters['notas'] = { in: 'query', type: 'string', description: 'Só estes códigos, separados por vírgula (impressão das selecionadas); dispensa o período' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Tamanho da página (até 500; -1 = todas)' } */
    cruzamentoFrete.index(req, res);
});

module.exports = router;
