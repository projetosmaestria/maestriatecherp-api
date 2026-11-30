var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var recebimentos = require("../../controllers/imobiliaria/recebimento_imovel");

/* GET Recebimentos por imóvel (Imobiliária > Relatórios gerenciais > Recebimentos por imóvel) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Títulos a receber de aluguel (ct_receb ligado ao movimento da locação), das empresas liberadas ao usuário, com os filtros do relatório do desktop. Uma linha por título; com <code>agrupar=proprietario</code>, uma por título e proprietário. Devolve <code>total</code> e <code>totais</code> (valor, juros, multa, desconto e valor pago). Período obrigatório (422 sem ele). Exige a permissão 457.01.<br><br>
        <b>Exemplo</b>: <code>GET /recebimento_imovel?tipo_data=pagamento&data_inicio=2025-10-01&data_fim=2025-10-31&nao_repassados=S</code>` */
    /* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'lancamento, pagamento ou vencimento (padrão).' } */
    /* #swagger.parameters['data_inicio'] = { in: 'query', type: 'string', required: true, example: '2025-10-01' } */
    /* #swagger.parameters['data_fim'] = { in: 'query', type: 'string', required: true, example: '2025-10-31' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Proprietário da ligação do título ou do movimento.' } */
    /* #swagger.parameters['pagamento'] = { in: 'query', type: 'string', description: 'todos, pagos (valor pago > 0) ou pendentes (= 0).' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'todos, descontado, cartorio, caucao ou perdido.' } */
    /* #swagger.parameters['tipo_loja'] = { in: 'query', type: 'string', description: 'todos, propria ou administrada.' } */
    /* #swagger.parameters['nao_repassados'] = { in: 'query', type: 'string', description: 'S: só aluguel a repassar sem lançamento definitivo em ordem de repasse.' } */
    /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'nenhum, imovel, proprietario ou locatario (ordem do relatório).' } */
    /* #swagger.parameters['ordem_data'] = { in: 'query', type: 'string', description: 'lancamento, pagamento ou vencimento (ordem do relatório).' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Documento, nosso número, locatário, proprietário, imóvel, código do título, locação ou ordem.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Códigos dos títulos (selecionados).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /recebimento_imovel/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', example: 100 } */
    recebimentos.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado de Recebimentos por imóvel. Exige 457.01.` */
    recebimentos.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas e o período inicial (o mês atual, por vencimento, como o desktop). Exige 457.01.` */
    recebimentos.opcoes(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `O título com as ligações ao movimento da locação (proprietário, imóvel, lançamento, situação do repasse) e os lançamentos de ordens de repasse gerados por ele (prévia). Título de empresa não liberada ou que não é de aluguel: 404. Exige 457.01.` */
    recebimentos.resumo(req, res);
});

module.exports = router;
