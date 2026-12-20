const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');

/*
 * Rotas de Pedagogia > Salas de Aula (controllers/pedagogia/cadastros/salas.js, motor em controllers/pedagogia/cadastros/index.js).
 * As consultas (GET) não exigem permissão (a escolha de sala nas turmas usa a listagem), mas só mostram as salas das empresas
 * liberadas ao usuário (Liberação de filial). Gravações conferem a permissão 1058 (.02 Novo, .03 Alterar, .04 Excluir) e
 * respondem 403 com o caminho de liberação.
 */
const router = express.Router();
const c = () => cadastros.controlador('salas');

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Salas de aula'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (empresas liberadas ao usuário) e filtros prontos do filtro avançado da listagem de salas de aula.` */
    c().filtros(req, res);
});

/* GET listas da tela (antes de /:id) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Salas de aula'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas da tela de salas: <code>empresas</code> liberadas ao usuário (filtro e campo do formulário). Base sem o banco da Pedagogia responde 503 com o aviso.` */
    c().opcoes(req, res);
});

/* GET listagem */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Salas de aula'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as salas de aula das empresas liberadas ao usuário, com empresa, situação, observações, turmas em andamento que usam a sala e a ocupação semanal (<code>minutos_semana</code>). Resposta { total, data }. Filtro avançado inválido: 422. Base sem o banco da Pedagogia responde 503 com o aviso.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Nome da sala ou observações (ou o código).' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Só as salas desta empresa.' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ativas, N inativas, vazio todas.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /sala/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}]. Padrão: empresa e nome da sala.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

/* GET prévia do registro (antes de /:id) */
router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Salas de aula'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da sala na listagem: os dados do registro com a ocupação da semana (<code>horarios</code>: dia, início, fim, turma e professor das turmas em andamento), as próximas atividades extra classe (<code>extras</code>) e reposições de aula (<code>reposicoes</code>) e as quantidades de cada uso. 404 se a sala não existe ou é de empresa não liberada ao usuário.` */
    c().resumo(req, res);
});

/* GET registro */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Salas de aula'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Sala pelo código. 404 se não existe ou é de empresa não liberada ao usuário.` */
    c().read(req, res);
});

/* POST inclui */
router.post('/', verificarjwt, exigir('1058.02'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Salas de aula'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui uma sala: { descricao (até 100, sem repetir na mesma empresa, sem diferenciar maiúsculas), empresa (código da empresa, liberada ao usuário), ativo (S/N), obs }. 422 com a lista de todos os problemas; 403 sem a permissão 1058.02; auditoria na inclusão.` */
    c().create(req, res);
});

/* PUT altera */
router.put('/:id', verificarjwt, exigir('1058.03'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Salas de aula'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a sala (mesmo corpo da inclusão). 404 se não existe ou é de empresa não liberada; 422 com os problemas; 403 sem a permissão 1058.03; auditoria com o antes e o depois.` */
    c().update(req, res);
});

/* DELETE exclui uma ou várias (códigos separados por vírgula; tudo ou nada) */
router.delete('/:id', verificarjwt, exigir('1058.04'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Salas de aula'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias salas (ex.: <code>DELETE /sala/3,7</code>). Tudo ou nada: sala usada em horários de turma, horários de atividade extra classe ou reposições de aula responde 409 com os vínculos e nenhuma é excluída (o caminho é inativar). 403 sem a permissão 1058.04.` */
    c().delete(req, res);
});

module.exports = router;
