var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var conciliacao_marketplace = require("../../controllers/financeiro/conciliacao_marketplace");

/* GET Contas do marketplace conectadas */
router.get('/contas', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Contas do Mercado Livre / Mercado Pago conectadas pela Loja de integrações, das empresas liberadas para o usuário. Os acessos nunca são devolvidos. conexao_disponivel indica se o servidor tem a aplicação da Xkey configurada. Permissão 465.01 ou 465.04.` */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Só as contas desta empresa/filial.', example: 1 } */
        /* #swagger.parameters['desconectadas'] = { in: 'query', type: 'string', description: 'Envie 1 para incluir as desconectadas.', example: '1' } */
    conciliacao_marketplace.listar(req, res);
});

/* POST Iniciar a conexão de uma conta */
router.post('/contas/conectar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Monta o endereço de autorização do Mercado Livre (OAuth com PKCE e state assinado, válido por 15 minutos) para o navegador abrir. A conta é gravada no retorno. Permissão 465.04.` */
        /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, apelido: 'Loja principal', retorno: 'https://saxweb.exemplo.com.br/financial/marketplace_reconciliation' } } */
    conciliacao_marketplace.conectar(req, res);
});

/* DELETE Desconectar uma conta */
router.delete('/contas/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Desconecta a conta: apaga os acessos gravados e marca como desconectada (os movimentos já trazidos ficam). Permissão 465.04.` */
    conciliacao_marketplace.desconectar(req, res);
});

/* GET Retorno do OAuth do Mercado Livre (público) */
router.get('/mercado_livre/retorno', (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.description = `URL de retorno cadastrada na aplicação da Xkey no Mercado Livre. Pública: a empresa, o usuário e a instalação vêm no state assinado. Encaminha para a instalação certa (MARKETPLACE_INSTALACOES) e mostra uma página ou volta à tela informada ao conectar.` */
    conciliacao_marketplace.retornoMercadoLivre(req, res);
});

module.exports = router;
