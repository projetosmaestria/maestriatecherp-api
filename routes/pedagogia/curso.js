const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');

/*
 * Rotas de Pedagogia > Cursos > Cursos (controllers/pedagogia/cadastros/cursos.js, motor em controllers/pedagogia/cadastros/index.js).
 * As consultas (GET) não exigem permissão: a busca de cursos de outras telas (turmas, orçamentos, CRM) usa a listagem. Gravações conferem a permissão 1055 (.02 Novo, .03 Alterar,
 * .04 Excluir) e respondem 403 com o caminho de liberação.
 */
const router = express.Router();
const c = () => cadastros.controlador('cursos');

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Cursos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da listagem de cursos.` */
    c().filtros(req, res);
});

/* GET listas do formulário (antes de /:id) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Cursos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas do formulário de cursos: <code>categorias</code> (status marcados como Curso), <code>relatorios</code>, <code>empresas</code> liberadas ao usuário, <code>condicoes</code> (tipos de condição de parcelamento com o desconto de pontualidade sugerido), <code>pacotes</code>, <code>subpacotes</code> (com o <code>pacote</code>), <code>formatos</code>, <code>avaliacoes</code> e <code>tipos_desconto</code>. Base sem o banco da Pedagogia responde 503 com o aviso.` */
    c().opcoes(req, res);
});

/* GET listagem */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Cursos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os cursos (banco da Pedagogia) com categoria, formato, contagem de pacotes, disciplinas e turmas e a carga horária em minutos (<code>carga_minutos</code>, soma da duração das aulas das disciplinas). Resposta { total, data }. Filtro avançado inválido: 422. Base sem o banco da Pedagogia responde 503 com o aviso.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Descrição ou sigla (ou o código).' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ativos, N inativos, vazio todos.' } */
    /* #swagger.parameters['formato'] = { in: 'query', type: 'string', description: 'MODULAR ou REGULAR.' } */
    /* #swagger.parameters['categoria'] = { in: 'query', type: 'integer', description: 'Categoria (código do status).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /curso/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

/* GET prévia do registro (antes de /:id) */
router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Cursos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia do curso na listagem: os dados do registro (com as listas de pacotes, disciplinas, condições e empresas) e as 5 <code>turmas</code> mais recentes. 404 se o curso não existe.` */
    c().resumo(req, res);
});

/* GET registro */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Cursos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Curso com as listas <code>pacotes</code> [{ pacote, sub_pacote, nome_pacote, nome_sub_pacote }], <code>disciplinas</code> [{ disciplina, pacote, sub_pacote, prioridade, media, frequencia, qtd_aulas, carga_minutos }], <code>condicoes</code> [{ tipo_condicao, tipo_desconto, valor, carencia, padrao }] e <code>empresas</code> [{ empresa, nome_empresa, situacao }]. 404 se não existe.` */
    c().read(req, res);
});

/* POST inclui */
router.post('/', verificarjwt, exigir('1055.02'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Cursos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui um curso: { descricao, sigla (até 5, sem repetir), categoria (status de curso), idade_minima, aulas_matricula, formato MODULAR|REGULAR, tipo_avaliacao POR PACOTE|POR DISCIPLINA (regular: sempre por disciplina), req_fundamental, req_ensinomedio, req_informatica, ativo (S/N), relatorio, obs, pacotes [{ pacote, sub_pacote }] (modular: ao menos um; pacote inteiro com sub_pacote 0 ou por sub-pacotes), disciplinas [{ disciplina, pacote, sub_pacote, media 0-10, frequencia 0-100 }] (ao menos uma; prioridade = ordem; no modular, cada pacote precisa de uma disciplina), condicoes [{ tipo_condicao, tipo_desconto VALOR|PERCENTUAL, valor maior que zero, carencia, padrao S/N (no máximo uma) }], empresas [códigos das empresas liberadas] }. 422 com a lista de todos os problemas; 403 sem a permissão 1055.02; auditoria na inclusão.` */
    c().create(req, res);
});

/* PUT altera */
router.put('/:id', verificarjwt, exigir('1055.03'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Cursos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o curso (mesmo corpo da inclusão; as listas são regravadas e as empresas não liberadas ao usuário que o curso já tinha são mantidas). 404 se não existe; 422 com os problemas; 403 sem a permissão 1055.03; auditoria com o antes e o depois.` */
    c().update(req, res);
});

/* DELETE exclui um ou vários (códigos separados por vírgula; tudo ou nada) */
router.delete('/:id', verificarjwt, exigir('1055.04'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Cursos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários cursos (ex.: <code>DELETE /curso/3,7</code>), com as listas do curso. Tudo ou nada: curso usado em turmas, avaliações, orçamentos/contratos ou no CRM responde 409 com os vínculos e nenhum é excluído (o caminho é inativar). 403 sem a permissão 1055.04.` */
    c().delete(req, res);
});

module.exports = router;
