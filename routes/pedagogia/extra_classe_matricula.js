const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/extra_classe_acoes');

/*
 * Rotas de Pedagogia > Atividade extra classe > Matrículas (controllers/pedagogia/cadastros/extra_matriculas.js e
 * controllers/pedagogia/extra_classe_acoes.js), das atividades visíveis ao usuário. Permissão 463 - Extra Classe:
 * .01 consultar, .05 matricular, alterar e remover, .08 acima da capacidade, .07 certificados e exportação.
 */
const router = express.Router();
const c = () => cadastros.controlador('extra_matriculas');

router.get('/filtros', verificarjwt, exigir('463.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Matrículas extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da listagem de matrículas.` */
    c().filtros(req, res);
});

router.get('/opcoes', verificarjwt, exigir('463.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Matrículas extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas da tela: <code>atividades</code> visíveis ao usuário e <code>tipos</code> de atividade.` */
    c().opcoes(req, res);
});

router.get('/certificados/:ids', verificarjwt, exigir('463.07'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Matrículas extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados dos certificados de conclusão (matrículas separadas por hífen ou vírgula, até 10): aluno, atividade, carga horária em minutos e empresa. 404 se alguma não existe ou não é visível ao usuário.` */
    acoes.certificados(req, res);
});

router.get('/', verificarjwt, exigir('463.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Matrículas extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as matrículas das atividades extra classe: aluno, contato, atividade, presenças, faltas e % de presença. Resposta { total, data }. Filtro avançado inválido: 422.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Aluno, CPF, atividade ou número da matrícula.' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ou N (matrícula).' } */
    /* #swagger.parameters['concluido'] = { in: 'query', type: 'string', description: 'S ou N (atividade).' } */
    /* #swagger.parameters['atividade'] = { in: 'query', type: 'integer', description: 'Atividade.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'integer', description: 'Tipo de atividade (status).' } */
    /* #swagger.parameters['pessoa'] = { in: 'query', type: 'integer', description: 'Aluno (cliente).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;codigo&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

router.get('/:id/resumo', verificarjwt, exigir('463.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Matrículas extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da matrícula: aluno, atividade e a presença em cada aula. 404 se não existe ou não é visível ao usuário.` */
    c().resumo(req, res);
});

router.get('/:id', verificarjwt, exigir('463.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Matrículas extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Matrícula pelo número. 404 se não existe ou não é visível ao usuário.` */
    c().read(req, res);
});

router.post('/', verificarjwt, exigir('463.05'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Matrículas extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Matricula: { atividade, pessoa (cliente), ativo, obs, confirmar }. Atividade ativa e não concluída, sem outra matrícula ativa da pessoa (422). Atividade lotada: 403 sem a 463.08; com ela, 409 com <code>precisa_confirmar</code> (reenvie com confirmar).` */
    acoes.gravarMatricula(req, res, 'create');
});

router.put('/:id', verificarjwt, exigir('463.05'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Matrículas extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a matrícula (mesmos campos). Com chamada, não troca o aluno nem a atividade (422). Reativar em atividade lotada segue a regra da inclusão.` */
    acoes.gravarMatricula(req, res, 'update');
});

router.delete('/:id', verificarjwt, exigir('463.05'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Matrículas extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias matrículas (ex.: <code>DELETE /extra_classe_matricula/3,7</code>). Tudo ou nada: com chamada, 409 (o caminho é inativar).` */
    c().delete(req, res);
});

module.exports = router;
