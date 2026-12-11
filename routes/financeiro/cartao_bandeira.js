var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var bandeira = require("../../controllers/financeiro/cartao_bandeira");

/* GET bandeiras */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as bandeiras de cartão (por rede e tipo), em ordem de nome. Banco sem as tabelas: 409 com <code>sem_tabela</code>.<br><br>
        <b>Exemplo</b>: <code>GET /cartao_bandeira?rede=0&tipo=02&limit=20</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras no nome da bandeira ou da rede (todas precisam aparecer), ou o código.', example: 'visa' } */
    /* #swagger.parameters['rede'] = { in: 'query', type: 'string', description: 'Código da rede; 0 para as bandeiras sem rede; vazio para todas.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: '01 Débito, 02 Crédito, 03 Voucher ou 06 PIX/QR Code.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /cartao_bandeira/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid escolhidas pelo usuário.', example: 'codigo,nome,rede,tipo,cartoes' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;nome&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    bandeira.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado da listagem de bandeiras de cartão.` */
    bandeira.filtros(req, res);
});

/* GET redes (antes de /:id) */
router.get('/redes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Redes (adquirentes) de cartão em ordem alfabética, com a quantidade de bandeiras de cada uma; <code>sem_rede</code> é a quantidade de bandeiras sem rede.` */
    bandeira.redes(req, res);
});

/* POST rede */
router.post('/redes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma rede de cartão. Nome obrigatório (até 30 caracteres) e sem repetir. Exige a permissão 1025.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { nome: 'Cielo' } } */
    bandeira.criarRede(req, res);
});

/* PUT rede */
router.put('/redes/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Renomeia a rede de cartão. Nome obrigatório (até 30 caracteres) e sem repetir. Exige a permissão 1025.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { nome: 'Cielo' } } */
    bandeira.alterarRede(req, res);
});

/* DELETE rede */
router.delete('/redes/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui a rede de cartão; com bandeiras, responde 409 e nada é excluído. Exige a permissão 1025.04.` */
    bandeira.excluirRede(req, res);
});

/* GET bandeira */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma bandeira de cartão, com a rede, o tipo e a quantidade de cartões das contas movimento que a usam (<code>cartoes</code>).` */
    bandeira.read(req, res);
});

/* PUT bandeira */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a bandeira. Tipo (01, 02, 03 ou 06) e nome (até 40 caracteres) obrigatórios; rede opcional (0 = sem rede); sem repetir nome na mesma rede e tipo. Exige a permissão 1025.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { rede_id: 1, tipo: '02', nome: 'Visa' } } */
    bandeira.update(req, res);
});

/* POST bandeira */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma bandeira de cartão. Tipo (01, 02, 03 ou 06) e nome (até 40 caracteres) obrigatórios; rede opcional (0 = sem rede); sem repetir nome na mesma rede e tipo. Exige a permissão 1025.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { rede_id: 1, tipo: '02', nome: 'Visa' } } */
    bandeira.create(req, res);
});

/* DELETE bandeira(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias bandeiras (códigos separados por vírgula), tudo ou nada: se alguma estiver em cartões das contas movimento, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 1025.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /cartao_bandeira/3,4</code>` */
    bandeira.delete(req, res);
});

module.exports = router;
