var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var talao_cheque = require("../../controllers/financeiro/talao_cheque");

/* GET contas que podem receber talão */
router.get('/contas', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Contas movimento que podem receber um talão de cheques: ativas, que não são do tipo caixa, de empresas liberadas ao usuário e, para quem não é supervisor, liberadas a ele em Colaboradores > Contas do colaborador. Exige a permissão 109.01.<br><br>
            <b>Exemplo</b>: <code>GET /talao_cheque/contas?texto=itau&limit=20</code>` */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca pelo código exato, nome, banco, agência ou conta corrente.', example: 'itau' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade por página (1 a 200, padrão 50).', example: 20 } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Registros a pular (paginação).', example: 0 } */
    talao_cheque.contas(req, res);
});

/* GET prévia do talão */
router.get('/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as folhas do talão (número com 6 dígitos, banco, agência e conta corrente), marcando em <code>codigo_existente</code> as que já estão cadastradas na conta. Não grava nada. No máximo 500 cheques por vez. Exige a permissão 109.01.<br><br>
            <b>Exemplo</b>: <code>GET /talao_cheque/previa?conta=3&primeiro=101&ultimo=120&data=2026-11-04</code>` */
        /* #swagger.parameters['conta'] = { in: 'query', type: 'integer', required: true, description: 'Código da conta movimento.', example: 3 } */
        /* #swagger.parameters['primeiro'] = { in: 'query', type: 'integer', required: true, description: 'Número do primeiro cheque.', example: 101 } */
        /* #swagger.parameters['ultimo'] = { in: 'query', type: 'integer', required: true, description: 'Número do último cheque.', example: 120 } */
        /* #swagger.parameters['data'] = { in: 'query', type: 'string', format: 'date', description: 'Data de cadastro do talão (AAAA-MM-DD). Padrão: hoje.', example: '2026-11-04' } */
    talao_cheque.previa(req, res);
});

/* POST grava o talão */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cadastra os cheques do talão em cheques emitidos (um por número, em aberto e sem valor), tudo ou nada. Se algum número já existir na conta, responde 409 com a lista em <code>repetidos</code>; para gravar mesmo assim, envie <code>confirmar_repetidos: true</code>. Exige a permissão 109.01.` */
        /* #swagger.parameters['body'] = { in: 'body', schema: { conta: 3, primeiro: 101, ultimo: 120, data: '2026-11-04', confirmar_repetidos: false } } */
    talao_cheque.create(req, res);
});

module.exports = router;
