var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var composicao = require("../../controllers/vendas/composicao_despesa");

/* GET despesas da composição de outras despesas acessórias */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as despesas que compõem "Outras despesas acessórias" do faturamento (tipo O = outra, A = aduaneira, I = IOF).<br><br>
        <b>Exemplo</b>: <code>GET /composicao_despesa?texto=siscomex&situacao=&limit=20</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras na descrição (todas precisam aparecer), ou o código.', example: 'siscomex' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'O, A ou I; vazio para todos.', example: 'A' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A (ativas, padrão quando omitido), I (inativas) ou vazio (todas).', example: '' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /composicao_despesa/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'usos,ultimo_uso' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todas.', example: 100 } */
    composicao.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da composição de outras despesas.` */
    composicao.filtros(req, res);
});

/* GET composição das outras despesas de um faturamento (antes de /:id) */
router.get('/faturamento/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Composição das outras despesas acessórias de um faturamento (só leitura): despesas gravadas na nota com o valor de cada uma, subtotais por tipo (aduaneira, IOF, outra), total e os valores da nota (outras despesas, despesa aduaneira e IOF). Mesma visibilidade do Gerenciador de faturamentos (404 fora dela). Exige a permissão 033.01.<br><br>
        <b>Exemplo</b>: <code>GET /composicao_despesa/faturamento/1</code>` */
    composicao.doFaturamento(req, res);
});

/* GET faturamentos que usam a despesa */
router.get('/:id/faturamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Faturamentos em que a despesa compõe as outras despesas, com o valor dela (mais recentes primeiro), com a mesma visibilidade do Gerenciador de faturamentos. Exige a permissão 033.01.` */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 200; padrão 50.', example: 50 } */
    composicao.faturamentos(req, res);
});

/* GET despesa */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma despesa da composição de outras despesas.` */
    composicao.read(req, res);
});

/* PUT despesa */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a despesa. Descrição obrigatória (até 50 caracteres, sem repetir), tipo O, A ou I e situação A ou I. Exige a permissão 353.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Taxa Siscomex', tipo: 'A', situacao: 'A' } } */
    composicao.update(req, res);
});

/* POST despesa */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma despesa (ativa). Descrição obrigatória (até 50 caracteres, sem repetir) e tipo O, A ou I. Exige a permissão 353.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Taxa Siscomex', tipo: 'A' } } */
    composicao.create(req, res);
});

/* DELETE despesa(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias despesas (códigos separados por vírgula), tudo ou nada: se alguma já foi usada em faturamento, responde 409 com a lista em <code>bloqueados</code> e nada é excluído (o caminho é inativar). Exige a permissão 353.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /composicao_despesa/3,4</code>` */
    composicao.delete(req, res);
});

module.exports = router;
