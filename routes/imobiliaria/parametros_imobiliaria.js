var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var parametros = require("../../controllers/imobiliaria/parametros_imobiliaria");

/* Imobiliária > Parâmetros gerais (uma configuração por empresa) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas, a empresa inicial (a do login com "Exigir a empresa nos cadastros", como o desktop) e o catálogo da tela: serviços padrão, grupos de contas contábeis e opções, com os rótulos e as explicações. Exige a permissão 460.01.` */
    parametros.opcoes(req, res);
});

router.get('/:filial', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Os parâmetros da empresa: serviços padrão, contas contábeis (com o código contábil e o relacional), opções, históricos contábeis por serviço e operação e serviços extras com as contas. Empresa ainda sem parâmetros: <code>existe = false</code> e tudo vazio. Empresa não liberada: 404. Exige 460.01.` */
    parametros.ler(req, res);
});

router.put('/:filial', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava os parâmetros da empresa (inclui na primeira vez), com as listas de históricos e de extras, numa transação, com a auditoria e o log do desktop. 422 com códigos inexistentes ou itens repetidos nas listas. Exige 460.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { servicos: { locacao: 1, taxa: 2 }, contas: { aluguel_propria_debito: 10, aluguel_propria_credito: 20 }, opcoes: { repasse_com_juros: 'S' }, historicos: [{ servico: 1, historico: 3, operacao: 'B' }], extras: [{ servico: 8, debito: 10, credito: 20 }] } } */
    parametros.gravar(req, res);
});

module.exports = router;
