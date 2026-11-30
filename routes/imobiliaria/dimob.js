var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dimob = require("../../controllers/imobiliaria/dimob");

/* GET Consulta Dimob (Imobiliária > Imposto de renda > Consulta Dimob) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os pares proprietário × locatário de cada locação no ano (mvto_irpf_cnpj, gravados pela geração do movimento), das empresas liberadas ao usuário, com os totais do ano do movimento (mvto_irpf_dimob): aluguel, taxa e I.R. da Dimob e rendimento, taxa e I.R. do informe. Devolve <code>total</code> e <code>totais</code>. Exige a permissão 461.01.<br><br>
        <b>Exemplo</b>: <code>GET /dimob?ano=2025&proprietario=32</code>` */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer', description: 'Ano-calendário.', example: 2025 } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Proprietário, locatário (nome ou CPF/CNPJ), imóvel, código ou locação.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /dimob/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', example: 100 } */
    dimob.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da Consulta Dimob.` */
    dimob.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas, o ano inicial (ano passado) e se o usuário pode alterar os valores (462.02).` */
    dimob.opcoes(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `O par com os totais do ano e os meses (prévia). Par de empresa não liberada: 404. Exige 461.01.` */
    dimob.resumo(req, res);
});

router.get('/:id/meses', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Os meses do par (mvto_irpf_dimob): do locatário do par e de outro locatário da locação sem par próprio, como o desktop. Exige 461.01.` */
    dimob.meses(req, res);
});

router.get('/:id/meses/:mes/recebimentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Recebimentos (títulos a receber) ligados ao mês pela geração. Exige 461.01.` */
    dimob.recebimentos(req, res);
});

router.get('/:id/meses/:mes/taxa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Taxa de administração (títulos a pagar ao proprietário) ligada ao mês. Exige 461.01.` */
    dimob.taxa(req, res);
});

router.get('/:id/meses/:mes/imposto', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lançamentos de I.R. da locação ligados ao mês. Exige 461.01.` */
    dimob.imposto(req, res);
});

router.put('/:id/meses/:mes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera os 6 valores do mês (Dimob: aluguel, taxa, I.R.; informe: rendimento, taxa, I.R.), como o "Alterar valores apurados para o Informe de Rendimentos" do desktop, com a auditoria e o log do desktop. 422 com valor inválido; 409 com geração em andamento. Exige 461.01 e 462.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { valor_aluguel_dimob: 1000, valor_taxa_dimob: 100, valor_ir_dimob: 0, base_calculo: 1000, valor_taxa: 100, valor_ir: 0 } } */
    dimob.alterarMes(req, res);
});

router.get('/:id/notas/mes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Notas fiscais de um cliente no mês (das empresas liberadas). Exige 461.01.` */
    /* #swagger.parameters['cliente'] = { in: 'query', type: 'integer', required: true } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', required: true, example: '2025-05' } */
    dimob.notasDoMes(req, res);
});

router.get('/:id/notas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Notas fiscais de serviço do proprietário no ano, somadas por cliente e mês (das empresas liberadas). Exige 461.01.` */
    dimob.notas(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `O par com os totais e os meses (o mesmo de /:id/resumo). Exige 461.01.` */
    dimob.resumo(req, res);
});

module.exports = router;
