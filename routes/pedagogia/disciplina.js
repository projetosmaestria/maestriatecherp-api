const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');

/*
 * Rotas de Pedagogia > Disciplinas (controllers/pedagogia/cadastros/disciplinas.js, motor em controllers/pedagogia/cadastros/index.js).
 * As consultas (GET) não exigem permissão: a busca de disciplinas do cadastro de cursos (helpers/buscas/disciplina.js) usa a
 * listagem. Gravações conferem a permissão 1057 (.02 Novo, .03 Alterar, .04 Excluir) e respondem 403 com o caminho de liberação.
 */
const router = express.Router();
const c = () => cadastros.controlador('disciplinas');

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Disciplinas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (cursos, pacotes e sub-pacotes) e filtros prontos do filtro avançado da listagem de disciplinas.` */
    c().filtros(req, res);
});

/* GET listas da tela (antes de /:id) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Disciplinas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas da tela de disciplinas: <code>cursos</code> (filtro rápido) e <code>integracao_saxweb</code> (true quando alguma empresa tem a integração SAXWeb antiga ativa: o formulário mostra o código da disciplina nela). Base sem o banco da Pedagogia responde 503 com o aviso.` */
    c().opcoes(req, res);
});

/* GET listagem */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Disciplinas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as disciplinas (banco da Pedagogia) com sigla, valor da hora-aula, situação, quantidade e duração total das aulas (<code>carga_minutos</code>) e quantidade de cursos que a usam. Resposta { total, data }. Filtro avançado inválido: 422. Base sem o banco da Pedagogia responde 503 com o aviso.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Descrição ou sigla (ou o código).' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ativas, N inativas, vazio todas.' } */
    /* #swagger.parameters['curso'] = { in: 'query', type: 'integer', description: 'Só as disciplinas deste curso.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /disciplina/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

/* GET prévia do registro (antes de /:id) */
router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Disciplinas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da disciplina na listagem: os dados do registro com as <code>aulas</code>, os <code>cursos</code> que a usam (pacote, sub-pacote, média e frequência) e as quantidades de turmas dos cursos, contratos de aluno e pautas de chamada. 404 se a disciplina não existe.` */
    c().resumo(req, res);
});

/* GET registro */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Disciplinas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Disciplina pelo código, com a lista <code>aulas</code> [{ codigo, descricao, duracao (HH:MM), minutos, prioridade, diferencial, qtd_conteudos, conteudos [{ codigo, descricao, prioridade, pautas (em quantas pautas de chamada foi dado) }] }] na ordem. 404 se não existe.` */
    c().read(req, res);
});

/* POST inclui */
router.post('/', verificarjwt, exigir('1057.02'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Disciplinas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui uma disciplina: { descricao (até 100), sigla (até 5, sem repetir, sem diferenciar maiúsculas), valor_hora (0 a 999,99), ativo (S/N), id_saxweb (opcional: código na integração SAXWeb antiga), aulas [{ descricao (até 100), duracao (HH:MM, maior que zero, até 99:59), diferencial (texto opcional, até 5.000), conteudos [{ descricao (até 100, sem repetir na aula) }] (opcional, até 200) }] (ao menos uma; a prioridade é a ordem da lista) }. 422 com a lista de todos os problemas; 403 sem a permissão 1057.02; auditoria na inclusão.` */
    c().create(req, res);
});

/* PUT altera */
router.put('/:id', verificarjwt, exigir('1057.03'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Disciplinas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a disciplina (mesmo corpo da inclusão). Cada aula que já existe vem com o <code>codigo</code> e é alterada no lugar; aula sem código é incluída e a que saiu da lista é removida com os conteúdos. Os <code>conteudos</code> da aula seguem a mesma regra (com <code>codigo</code> altera, sem código inclui, fora da lista remove); aula sem o campo <code>conteudos</code> ou <code>diferencial</code> mantém o que está gravado. Conteúdo já dado em pauta de chamada não pode ser removido, nem a aula dele (422). <code>id_saxweb</code> ausente mantém o valor gravado. 404 se não existe; 422 com os problemas; 403 sem a permissão 1057.03; auditoria com o antes e o depois.` */
    c().update(req, res);
});

/* DELETE exclui uma ou várias (códigos separados por vírgula; tudo ou nada) */
router.delete('/:id', verificarjwt, exigir('1057.04'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Disciplinas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias disciplinas (ex.: <code>DELETE /disciplina/3,7</code>), com as aulas e os conteúdos. Tudo ou nada: disciplina usada em cursos, contratos de aluno, pautas de chamada ou avaliações responde 409 com os vínculos e nenhuma é excluída (o caminho é inativar). 403 sem a permissão 1057.04.` */
    c().delete(req, res);
});

module.exports = router;
