const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');

/*
 * Rotas de Pedagogia > Cursos > Sub-pacotes (controllers/pedagogia/cadastros/sub_pacotes.js, motor em controllers/pedagogia/cadastros/index.js).
 * As consultas (GET) não exigem permissão: o cadastro de cursos usa a listagem. Gravações conferem a permissão 1056 (.02 Novo, .03 Alterar,
 * .04 Excluir) e respondem 403 com o caminho de liberação.
 */
const router = express.Router();
const c = () => cadastros.controlador('sub_pacotes');

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Sub-pacotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da listagem de sub-pacotes.` */
    c().filtros(req, res);
});

/* GET listas do formulário (antes de /:id) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Sub-pacotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista <code>pacotes</code> [{ valor, texto, ativo }] para o formulário e o filtro.` */
    c().opcoes(req, res);
});

/* GET listagem */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Sub-pacotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os sub-pacotes (sem o registro 0 INDEFINIDO do desktop) com o pacote e as contagens de cursos e disciplinas. Resposta { total, data }. Filtro avançado inválido: 422. Base sem o banco da Pedagogia responde 503 com o aviso.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Descrição do sub-pacote ou do pacote (ou o código).' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ativos, N inativos, vazio todos.' } */
    /* #swagger.parameters['pacote'] = { in: 'query', type: 'integer', description: 'Só os sub-pacotes deste pacote.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /pacote_sub/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

/* GET registro */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Sub-pacotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Sub-pacote com o pacote. 404 se não existe.` */
    c().read(req, res);
});

/* POST inclui */
router.post('/', verificarjwt, exigir('1056.02'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Sub-pacotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui um sub-pacote: { pacote (obrigatório; ativo), descricao (obrigatória, até 100, sem repetir no mesmo pacote), ativo (S/N) }. 422 com os problemas; 403 sem a permissão 1056.02; auditoria.` */
    c().create(req, res);
});

/* PUT altera */
router.put('/:id', verificarjwt, exigir('1056.03'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Sub-pacotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o sub-pacote (mesmo corpo). O pacote de um sub-pacote usado em cursos ou turmas não pode ser trocado (422). 404 se não existe; 403 sem a permissão 1056.03; auditoria.` */
    c().update(req, res);
});

/* DELETE exclui um ou vários (códigos separados por vírgula; tudo ou nada) */
router.delete('/:id', verificarjwt, exigir('1056.04'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Sub-pacotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários sub-pacotes. Tudo ou nada: sub-pacote usado em cursos, disciplinas de curso ou horários de turma responde 409 com os vínculos (o caminho é inativar). 403 sem a permissão 1056.04.` */
    c().delete(req, res);
});

module.exports = router;
