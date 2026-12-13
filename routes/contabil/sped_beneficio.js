var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var beneficio = require("../../controllers/contabil/sped_beneficio");

/* GET indicador de benefício por código de ajuste */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Lista os códigos de ajuste com o indicador de benefício (IND_BENEFICIO) que vai no C197, D197, E111, E220 e 1921 a partir do leiaute 021 (01/01/2027). Código sem cadastro vai como 0. Vale para todas as empresas. Exige 692.01 (403).<br><br>
        <b>Exemplo</b>: <code>GET /contabil_sped_beneficio?uf=PR</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Parte do código ou da descrição.', example: 'PR02' } */
    /* #swagger.parameters['uf'] = { in: 'query', type: 'string', description: 'Sigla da UF (dois primeiros caracteres do código).', example: 'PR' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'A = ajuste da apuração (8 caracteres); D = ajuste do documento (10 caracteres).' } */
    /* #swagger.parameters['indicador'] = { in: 'query', type: 'string', description: '0, 1, 2, 3 ou 9.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_sped_beneficio/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/contabil_sped_beneficio).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total.' } */
    beneficio.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado do indicador de benefício. Exige 692.01.` */
    beneficio.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Indicadores (0, 1, 2, 3, 9 com o texto), tipos de ajuste (8 ou 10 caracteres) e UFs aceitas no código. Exige 692.01.` */
    beneficio.opcoes(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Um código de ajuste com o indicador. Exige 692.01; 404 se não existe.` */
    beneficio.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Inclui um código de ajuste (8 caracteres para a apuração ou 10 para o documento, começando pela UF; gravado em maiúsculas) com o indicador (0, 1, 2, 3 ou 9) e a descrição. Exige 692.02 (403); 422 com todos os problemas; 409 se o código já existe.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { cod_aj: 'PR020211', indicador: '0', descricao: 'Recuperação de ICMS ST' } } */
    beneficio.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Altera o indicador, a descrição ou o próprio código. Exige 692.03 (403); 404, 409 e 422 como na inclusão.` */
    beneficio.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Exclui um ou vários códigos (separados por vírgula), tudo ou nada (404 se algum não existe). O código excluído passa a ir no arquivo com o indicador 0. Exige 692.04.` */
    beneficio.delete(req, res);
});

module.exports = router;
