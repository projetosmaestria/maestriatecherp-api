var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cheque_receber = require("../../controllers/financeiro/cheque_receber");

/* GET Cheque receber */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cheques a receber para os dashboards do Financeiro (sem paginação): situacao (A = a compensar: em carteira e em caixa; ou C,X,D,P,T,S),
            filial (empresa do título recebido com o cheque), projeto (do título recebido), data_inicial/data_final no vencimento.
            Resposta: { total, data: [{ codigo, num_cheque, valor, vencimento, situacao, banco, agencia, conta, emitente, cliente, conta_detalhes, fornecedor }] }.
            A tela de cheques recebidos usa /cheque_recebido.` */
    cheque_receber.index(req, res);
});

/* GET Cheques receber */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna um cheque a receber pelo código, incluindo os dados da <b>série</b> vinculada.` */
    cheque_receber.read(req, res);
});

/* PUT Cheque receber */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza um cheque a receber existente.<br><br>
            Principais campos do body: <b>cliente</b>, <b>num_cheque</b>, <b>banco</b>, <b>agencia</b>, <b>conta</b>, <b>vencimento</b>, <b>valor</b>, <b>data_baixa</b> e <b>situacao</b>.` */
    cheque_receber.update(req, res);
});

/* POST Cheque receber */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um novo cheque a receber.<br><br>
            Principais campos do body: <b>cliente</b>, <b>num_cheque</b>, <b>banco</b>, <b>agencia</b>, <b>conta</b>, <b>vencimento</b>, <b>valor</b> e <b>situacao</b>. A data de cadastro é preenchida automaticamente com a data atual.` */
    cheque_receber.create(req, res);
});

/* DELETE Cheque receber */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais cheques a receber. Aceita múltiplos códigos separados por vírgula no parâmetro id (ex.: 12,15,20).` */
    cheque_receber.delete(req, res);
});

module.exports = router;
