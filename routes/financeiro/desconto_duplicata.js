var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var desconto = require("../../controllers/financeiro/desconto_duplicata");

/* GET descontos */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os descontos de duplicatas (borderôs de desconto bancário), dos mais recentes para os mais antigos, com <code>contagem</code> por situação (A aberto, D descontado). Só as empresas liberadas. Exige 129.01 (Descontos de duplicatas > Acessar).<br><br>
        <b>Exemplo</b>: <code>GET /desconto_duplicata?situacao=A&data_inicial=2026-10-01</code>` */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A (aberto) ou D (descontado); vazio para todos.' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código, empresa, código ou nome do fornecedor, conta ou histórico.' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Data do desconto a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data do desconto até (AAAA-MM-DD).' } */
    /* #swagger.parameters['conta'] = { in: 'query', type: 'integer', description: 'Código da conta do banco.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /desconto_duplicata/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data_desconto&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    desconto.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Catálogo do filtro avançado da listagem de descontos de duplicatas.` */
    desconto.filtros(req, res);
});

router.get('/padroes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresa e tipo de recebimento padrão do desconto (parâmetro da empresa REC_PADRAO_DESC), usados ao abrir um desconto novo.` */
    desconto.padroes(req, res);
});

router.get('/contas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Contas ativas que podem receber o desconto (não caixa), liberadas ao usuário (texto, limit, offset). Exige 129.01.` */
    desconto.contas(req, res);
});

router.get('/titulos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Títulos a receber que podem entrar no desconto: em aberto, vencimento depois da data do desconto, não agrupados, não descontados e fora de outro desconto ativo (mais os que já estão no desconto informado). Até 3.000 por vez (<code>mais</code> indica que há outros). Exige 129.01.` */
    /* #swagger.parameters['data_desconto'] = { in: 'query', type: 'string', description: 'Data do desconto (AAAA-MM-DD); define os dias de cada título.' } */
    /* #swagger.parameters['desconto'] = { in: 'query', type: 'integer', description: 'Código do desconto em alteração (os títulos dele vêm marcados).' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Documento, bloqueto, cliente, valor, remessa ou código.' } */
    /* #swagger.parameters['tipo_recebimento'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['campo_data'] = { in: 'query', type: 'string', description: 'vencimento (padrão) ou lancamento.' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string' } */
    desconto.titulos(req, res);
});

router.get('/titulo/:id/cancelamento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados para cancelar o desconto de um título a receber (desconto, conta, planos e histórico sugerido). 409 quando o título não está descontado, está baixado ou o desconto não foi efetuado. Exige 102.10 (Recebimentos > Cancelar desconto).` */
    desconto.previaCancelamento(req, res);
});

router.post('/titulo/:id/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cancela o desconto do título (o banco devolveu o título): débito do valor na conta, juros cobrados pelo banco como título a pagar já pago, e o título volta a não descontado. Exige 102.10.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { conta: 3, plano: 120, plano_juros: 450, centro: 0, juros: 12.5, historico: 'Cancelamento do desconto da duplicata 123/1' } } */
    desconto.cancelarTitulo(req, res);
});

router.post('/titulo/:id/estornar_cancelamento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna o cancelamento do desconto do título: ele volta descontado, o valor volta para a conta e o pagamento dos juros do cancelamento é excluído. Exige 102.10.` */
    desconto.estornarCancelamento(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Desconto com os títulos, os pagamentos gerados, o resumo (totais, prazo médio, títulos sem juros, cancelados) e o que pode ser feito. Exige 129.01; empresa não liberada: 404.` */
    desconto.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Novo desconto (aberto). Os títulos ficam marcados como descontados; nada entra na conta até a efetivação. 422 com a lista dos problemas. Exige 129.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data_desconto: '2026-11-10', conta: 3, filial: 1, fornecedor: 45, historico: 'Borderô 123', valor_iof: 10, valor_contrato: 0, valor_documento: 0, plano_dinheiro: 120, plano_juros: 450, plano_iof: 451, centro: 0, centro_juros: 0, centro_iof: 0, titulos: [{ codigo: 88412, valor_juros: 12.3 }] } } */
    desconto.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o desconto aberto (o efetuado responde 409). Exige 129.03.` */
    desconto.update(req, res);
});

router.post('/:id/efetuar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Efetua o desconto: crédito de cada título na conta do banco e títulos a pagar já pagos para os juros, IOF, contrato e documento. Exige 129.04.` */
    desconto.efetuar(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna o desconto efetuado (desfaz os lançamentos e os pagamentos gerados). 409 com título de desconto cancelado ou lançamento conciliado. Exige 129.05.` */
    desconto.estornar(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários descontos (códigos separados por vírgula), tudo ou nada; o efetuado é estornado antes (exige também 129.05). Exige 129.06.` */
    desconto.delete(req, res);
});

module.exports = router;
