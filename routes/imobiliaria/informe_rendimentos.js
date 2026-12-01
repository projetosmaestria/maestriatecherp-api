var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ir = require("../../controllers/imobiliaria/imposto_renda");

/* GET informe de rendimentos (Imobiliária > Imposto de renda > Informe de rendimentos) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do comprovante de rendimentos pagos e de retenção de IRF - aluguéis (relatorioInformeRendimentos.fr3), pelo movimento gerado do ano: um informe por empresa + proprietário + locatário + imóvel + locação, com os meses (valor bruto, taxa de administração, rendimento tributado, IRRF e líquido) e os totais, e a fonte pagadora de cada empresa. Só as empresas liberadas ao usuário. Com <code>somente_total=1</code>, só a quantidade de informes e de proprietários. Exige a permissão 462.01.` */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer', required: true, example: 2025 } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (vazio ou 0 = todas as liberadas).' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', example: '1' } */
    ir.informe(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário, a empresa inicial e o ano-calendário inicial (ano passado).` */
    ir.informeOpcoes(req, res);
});

module.exports = router;
