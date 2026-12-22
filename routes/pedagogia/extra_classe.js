const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/extra_classe_acoes');

/*
 * Rotas de Pedagogia > Atividade extra classe > Atividades (controllers/pedagogia/cadastros/extra_classes.js e
 * controllers/pedagogia/extra_classe_acoes.js). Só as atividades com aula em sala das empresas liberadas ao usuário, ou
 * ainda sem aula. Permissão 463 - Extra Classe: .01 consultar, .02 novo, .03 alterar, .04 excluir, .06 chamada,
 * .07 pauta e exportação. Sem permissão: 403 com o caminho de liberação.
 */
const router = express.Router();
const c = () => cadastros.controlador('extra_classes');

router.get('/filtros', verificarjwt, exigir('463.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da listagem de atividades extra classe.` */
    c().filtros(req, res);
});

router.get('/opcoes', verificarjwt, exigir('463.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas da tela: <code>tipos</code> (status com a opção "Atividade extra classe"), <code>salas</code> e <code>empresas</code> liberadas e <code>responsaveis</code> já usados.` */
    c().opcoes(req, res);
});

router.get('/', verificarjwt, exigir('463.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as atividades extra classe: tipo, responsável, capacidade, matrículas ativas, aulas, carga horária e andamento (SEM_AULAS, A_INICIAR, EM_ANDAMENTO, AULAS_ENCERRADAS ou CONCLUIDA). Resposta { total, data }. Filtro avançado inválido: 422.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Descrição, tipo, responsável ou código.' } */
    /* #swagger.parameters['concluido'] = { in: 'query', type: 'string', description: 'S ou N.' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ou N.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'integer', description: 'Tipo de atividade (status).' } */
    /* #swagger.parameters['responsavel'] = { in: 'query', type: 'integer', description: 'Responsável (colaborador).' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa das salas.' } */
    /* #swagger.parameters['sala'] = { in: 'query', type: 'integer', description: 'Sala.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;codigo&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

router.get('/:id/resumo', verificarjwt, exigir('463.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da atividade: os dados, as próximas aulas, as matrículas ativas com presenças e faltas e a presença geral. 404 se não existe ou é de empresa não liberada.` */
    c().resumo(req, res);
});

router.get('/:id/chamada', verificarjwt, exigir('463.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Chamada da atividade: as datas de aula (com ou sem chamada) e os alunos da data escolhida, com a presença já gravada. 422 se não há aula na data.` */
    /* #swagger.parameters['data'] = { in: 'query', type: 'string', description: 'Data da aula (AAAA-MM-DD); padrão: a primeira sem chamada.' } */
    acoes.chamada(req, res);
});

router.put('/:id/chamada', verificarjwt, exigir('463.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava ou corrige a chamada de uma data: { data, presencas: [{ matricula, presente (S ou N) }] }, com todas as matrículas ativas. Tudo ou nada. 422 com quem ficou sem marcação; o histórico da atividade guarda o antes e o depois.` */
    acoes.lancarChamada(req, res);
});

router.get('/:id/pauta', verificarjwt, exigir('463.07'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados da pauta de chamada em branco: a atividade, a empresa, as aulas e as matrículas ativas.` */
    acoes.pauta(req, res);
});

router.get('/:id', verificarjwt, exigir('463.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Atividade pelo código, com as aulas (<code>aulas</code>: data, início, fim, sala e se a data já tem chamada). 404 se não existe ou é de empresa não liberada.` */
    c().read(req, res);
});

router.post('/', verificarjwt, exigir('463.02'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra a atividade: { descricao, tipo, responsavel, capacidade (0 = sem limite), valor, permite_aluno, ativo, concluido, obs, aulas: [{ data, inicio, fim, sala }], confirmar }. Sala ocupada: 409 com <code>precisa_confirmar</code> (reenvie com confirmar). 422 com todos os problemas.` */
    acoes.gravarAtividade(req, res, 'create');
});

router.put('/:id', verificarjwt, exigir('463.03'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a atividade (mesmos campos do cadastro; a aula com <code>codigo</code> é alterada no lugar). Aula de data com chamada não sai nem muda de data (422). Sala ocupada: 409 com <code>precisa_confirmar</code>.` */
    acoes.gravarAtividade(req, res, 'update');
});

router.delete('/:id', verificarjwt, exigir('463.04'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Atividades extra classe'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias atividades (ex.: <code>DELETE /extra_classe/3,7</code>), com as aulas. Tudo ou nada: com matrícula ou chamada, 409 com os vínculos (o caminho é inativar ou concluir).` */
    c().delete(req, res);
});

module.exports = router;
