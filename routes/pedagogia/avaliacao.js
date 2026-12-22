const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/avaliacao_acoes');

/*
 * Rotas de Pedagogia > Turmas > Avaliações (controllers/pedagogia/cadastros/avaliacoes.js no motor de cadastros e
 * controllers/pedagogia/avaliacao_acoes.js). Só as avaliações das turmas das empresas liberadas ao usuário (Liberação de
 * filial). Permissão 1061 - Avaliações: .01 consultar, .02 lançar, .03 alterar notas, .04 excluir, .05 relatórios.
 * Sem permissão: 403 com o caminho de liberação.
 */
const router = express.Router();
const c = () => cadastros.controlador('avaliacoes');

router.get('/filtros', verificarjwt, exigir('1061.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Avaliações'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (empresas liberadas, cursos, turmas, disciplinas, tipos de avaliação) e filtros prontos do filtro avançado da listagem de avaliações.` */
    c().filtros(req, res);
});

router.get('/opcoes', verificarjwt, exigir('1061.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Avaliações'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas da tela de avaliações: <code>empresas</code> liberadas, <code>cursos</code>, <code>turmas</code> (das empresas liberadas, com o curso e se está encerrada), <code>disciplinas</code>, <code>tipos</code> (status marcados como "Pedagógico: tipo de avaliação", com <code>ativo</code>) e <code>disciplinas_curso</code> (códigos das disciplinas de cada curso).` */
    c().opcoes(req, res);
});

router.get('/alunos', verificarjwt, exigir('1061.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Avaliações'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Para lançar as notas: os alunos da turma (contratos ativos e os que já têm nota na avaliação, com <code>situacao_na_turma</code> ATIVO, REMOVIDO, TRANSFERIDO ou FORA e a nota), as avaliações da disciplina na turma, a soma dos pesos das outras (<code>soma_outros</code>), quanto ainda cabe até 10 (<code>disponivel</code>) e os mínimos do curso (<code>minimos</code>: média e frequência). 404 para turma de empresa não liberada.` */
    /* #swagger.parameters['turma'] = { in: 'query', type: 'integer', required: true, description: 'Turma.' } */
    /* #swagger.parameters['disciplina'] = { in: 'query', type: 'integer', description: 'Disciplina (para as avaliações e a soma dos pesos).' } */
    /* #swagger.parameters['avaliacao'] = { in: 'query', type: 'integer', description: 'Avaliação que está sendo alterada (as notas dela e o peso dela fora da soma).' } */
    acoes.alunos(req, res);
});

router.get('/turma/:turma/notas', verificarjwt, exigir('1061.05'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Avaliações'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Notas da turma (relatório): para cada disciplina com avaliação (ou só a informada), as avaliações (tipo e peso), a soma dos pesos, os mínimos do curso, se a disciplina foi finalizada e cada aluno com as notas (por código da avaliação; nula = sem nota), a média ponderada, as notas pendentes, a frequência nas aulas lançadas e a situação (EM_ANDAMENTO, NOTAS_PENDENTES, APROVADO, REPROVADO_NOTA, REPROVADO_FREQUENCIA). 404 para turma de empresa não liberada ou sem avaliação.` */
    /* #swagger.parameters['disciplina'] = { in: 'query', type: 'integer', description: 'Só esta disciplina.' } */
    acoes.notasDaTurma(req, res);
});

router.get('/', verificarjwt, exigir('1061.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Avaliações'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as avaliações das turmas das empresas liberadas ao usuário: tipo, turma, curso, disciplina, peso, data, alunos ativos (<code>qtd_alunos</code>), notas lançadas, alunos sem nota (<code>pendentes</code>), média, menor e maior nota da turma e a soma dos pesos da disciplina na turma. Resposta { total, data }. Filtro avançado inválido: 422. Base sem o banco da Pedagogia: 503.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Turma, curso, disciplina, tipo de avaliação, observação ou número da avaliação ou da turma.' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa da turma.' } */
    /* #swagger.parameters['curso'] = { in: 'query', type: 'integer', description: 'Curso.' } */
    /* #swagger.parameters['turma'] = { in: 'query', type: 'integer', description: 'Turma.' } */
    /* #swagger.parameters['disciplina'] = { in: 'query', type: 'integer', description: 'Disciplina.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'integer', description: 'Tipo de avaliação (código do status).' } */
    /* #swagger.parameters['pendentes'] = { in: 'query', type: 'string', description: 'S com aluno sem nota, N com todas as notas.' } */
    /* #swagger.parameters['data_de'] = { in: 'query', type: 'string', description: 'Data da avaliação a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_ate'] = { in: 'query', type: 'string', description: 'Data da avaliação até (AAAA-MM-DD).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /avaliacao/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data&quot;,&quot;ordem&quot;:&quot;desc&quot;}]. Padrão: mais recentes primeiro.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

router.get('/:id/resumo', verificarjwt, exigir('1061.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Avaliações'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da avaliação: os dados, os alunos com a nota (nula = sem nota) e a situação na turma, e as avaliações da disciplina na turma com os pesos (<code>avaliacoes_disciplina</code>). 404 se não existe ou é de turma de empresa não liberada.` */
    c().resumo(req, res);
});

router.get('/:id', verificarjwt, exigir('1061.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Avaliações'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Avaliação pelo código, com os alunos e as notas. 404 se não existe ou é de turma de empresa não liberada.` */
    c().read(req, res);
});

router.post('/', verificarjwt, exigir('1061.02'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Avaliações'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lança uma avaliação: { turma (liberada ao usuário), disciplina (do curso da turma), tipo (status "Pedagógico: tipo de avaliação", ativo), peso (maior que 0; a soma dos pesos da disciplina na turma até 10), data (AAAA-MM-DD), obs (até 100), notas: [{ contrato, nota }] }. Nota de 0 a 10 com uma casa ("8,5" ou 8.5); em branco = sem nota (não é gravada). Só contratos ativos da turma. Um tipo por turma e disciplina. 422 com a lista de todos os problemas; 403 sem a permissão 1061.02; auditoria com as notas.` */
    c().create(req, res);
});

router.put('/:id', verificarjwt, exigir('1061.03'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Avaliações'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera peso, data, observação e notas da avaliação (turma, disciplina e tipo ficam os da avaliação). Nota em branco apaga a nota do aluno; contrato que não vem no corpo fica como está. A data vai para todas as notas. 404 se não existe ou é de turma de empresa não liberada; 422 com os problemas; 403 sem a permissão 1061.03; auditoria com o antes e o depois de cada nota.` */
    c().update(req, res);
});

router.delete('/:id', verificarjwt, exigir('1061.04'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Avaliações'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias avaliações (ex.: <code>DELETE /avaliacao/3,7</code>) com as notas delas; o log guarda as notas apagadas. Códigos inexistentes ou de turma de empresa não liberada são ignorados (404 se nenhum for encontrado). 403 sem a permissão 1061.04.` */
    c().delete(req, res);
});

module.exports = router;
