const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/reposicao_acoes');

/*
 * Rotas de Pedagogia > Agendamentos > Reposições (controllers/pedagogia/cadastros/reposicoes.js no motor de cadastros e
 * controllers/pedagogia/reposicao_acoes.js para as ações). A reposição nasce da falta do aluno na chamada (também pela
 * pauta: POST /pauta/:id/chamada/:controle/reposicao). Só as das empresas liberadas ao usuário (Liberação de filial).
 * Permissões das Pautas de chamada: 1059.01 consultar, 1059.06 agendar, alterar, excluir e presença (a guia e a
 * exportação usam 1059.03 no SAX Web). Sem permissão: 403 com o caminho de liberação.
 */
const router = express.Router();
const c = () => cadastros.controlador('reposicoes');

router.get('/filtros', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Reposições'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (empresas liberadas, cursos, turmas, professores, salas, disciplinas, onde repor, presença) e filtros prontos do filtro avançado da listagem de reposições.` */
    c().filtros(req, res);
});

router.get('/opcoes', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Reposições'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas da tela de reposições: <code>empresas</code> liberadas, <code>cursos</code>, <code>turmas</code>, <code>professores</code> e <code>salas</code> com reposição, <code>disciplinas</code>, <code>tipos</code> (OUTRA_TURMA, DIA_ESPECIAL), <code>presencas</code> (AGUARDANDO, COMPARECEU, FALTOU) e <code>momentos</code> (PROXIMAS, REALIZADAS).` */
    c().opcoes(req, res);
});

router.get('/faltas', verificarjwt, exigir('1059.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Reposições'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Faltas que podem ganhar reposição: alunos que faltaram em aulas lançadas, sem justificativa e sem reposição, das empresas liberadas, mais recentes primeiro. Resposta { total, data: [{ controle, pauta, contrato, aluno, nome, data, hora, turma, curso, disciplina, faltas_consecutivas }] }.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Aluno, turma, disciplina ou número do contrato.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 30, até 100.' } */
    acoes.faltas(req, res);
});

router.get('/conflitos', verificarjwt, exigir('1059.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Reposições'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Aviso de agenda (não bloqueia): professor ou sala com outra reposição ou com aula da pauta no mesmo dia e horário. A turma de destino da reposição não conta. Resposta { avisos: [texto] }.` */
    /* #swagger.parameters['data'] = { in: 'query', type: 'string', description: 'Data da reposição (AAAA-MM-DD).' } */
    /* #swagger.parameters['hora_inicio'] = { in: 'query', type: 'string', description: 'Início (HH:MM).' } */
    /* #swagger.parameters['hora_fim'] = { in: 'query', type: 'string', description: 'Fim (HH:MM).' } */
    /* #swagger.parameters['professor'] = { in: 'query', type: 'integer', description: 'Professor da reposição.' } */
    /* #swagger.parameters['sala'] = { in: 'query', type: 'integer', description: 'Sala da reposição.' } */
    /* #swagger.parameters['turma'] = { in: 'query', type: 'integer', description: 'Turma de destino (as aulas dela não contam).' } */
    /* #swagger.parameters['ignorar'] = { in: 'query', type: 'string', description: 'Reposição que está sendo alterada.' } */
    acoes.conflitos(req, res);
});

router.get('/', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Reposições'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as reposições de aula das empresas liberadas ao usuário: aluno, contrato, aula perdida (data, turma, curso, disciplina), onde repor (outra turma ou dia especial), data, horário, professor, sala e presença (AGUARDANDO, COMPARECEU, FALTOU; sem_presenca = S quando já passou sem registro). Resposta { total, data }. Filtro avançado inválido: 422. Base sem o banco da Pedagogia: 503.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Aluno, turma, disciplina, professor, sala, curso, número da reposição ou do contrato.' } */
    /* #swagger.parameters['momento'] = { in: 'query', type: 'string', description: 'PROXIMAS (de hoje em diante) ou REALIZADAS (até ontem).' } */
    /* #swagger.parameters['presenca'] = { in: 'query', type: 'string', description: 'AGUARDANDO, COMPARECEU ou FALTOU.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'OUTRA_TURMA ou DIA_ESPECIAL.' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa da turma da aula perdida.' } */
    /* #swagger.parameters['curso'] = { in: 'query', type: 'integer', description: 'Curso da turma da aula perdida.' } */
    /* #swagger.parameters['turma'] = { in: 'query', type: 'integer', description: 'Turma da aula perdida.' } */
    /* #swagger.parameters['turma_reposicao'] = { in: 'query', type: 'integer', description: 'Turma onde a aula é reposta.' } */
    /* #swagger.parameters['professor'] = { in: 'query', type: 'integer', description: 'Professor da reposição.' } */
    /* #swagger.parameters['data_de'] = { in: 'query', type: 'string', description: 'Reposições a partir desta data (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_ate'] = { in: 'query', type: 'string', description: 'Reposições até esta data (AAAA-MM-DD).' } */
    /* #swagger.parameters['contrato'] = { in: 'query', type: 'integer', description: 'Só deste contrato.' } */
    /* #swagger.parameters['aluno'] = { in: 'query', type: 'integer', description: 'Só deste aluno (cliente).' } */
    /* #swagger.parameters['pauta'] = { in: 'query', type: 'integer', description: 'Só as faltas desta aula (pauta).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /reposicao/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data&quot;,&quot;ordem&quot;:&quot;asc&quot;}]. Padrão: data e hora da reposição.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

router.get('/:id/resumo', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Reposições'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da reposição na listagem: os dados, os contatos do aluno, o status do contrato, as faltas seguidas, os conteúdos da aula perdida e a observação. 404 se não existe ou é de empresa não liberada.` */
    c().resumo(req, res);
});

router.get('/:id/opcoes', verificarjwt, exigir('1059.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Reposições'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Para alterar a reposição: a reposição atual, a aula perdida, o aluno, as <code>turmas</code> do mesmo curso (com <code>bloqueio</code> quando não podem receber: status fora dos parâmetros ou a aula já dada) e as <code>salas</code>.` */
    acoes.opcoes(req, res);
});

router.put('/:id/presenca', verificarjwt, exigir('1059.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Reposições'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Presença do aluno na reposição: { presente: S|N|vazio }. Só a partir do dia da reposição. Reposição com presença vale como presença na aula perdida; faltas e status do contrato são refeitos.` */
    acoes.presenca(req, res);
});

router.put('/:id', verificarjwt, exigir('1059.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Reposições'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a reposição: { tipo: OUTRA_TURMA|DIA_ESPECIAL, turma, data, hora_inicio, hora_fim, professor, sala, justificativa }, com as regras do agendamento (turma do mesmo curso, com status que recebe reposição e que ainda não deu a aula; professor, sala e horário do horário da turma quando não informados; data não antes da aula perdida). Com a presença já registrada só a observação muda. Resposta com <code>avisos</code> de agenda (professor ou sala ocupados). 422 com a lista dos problemas.` */
    acoes.alterar(req, res);
});

router.delete('/:id', verificarjwt, exigir('1059.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Reposições'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui as reposições (códigos separados por vírgula) numa transação só: todas ou nenhuma. Cada uma desmarca a falta, fica registrada no histórico do aluno e refaz as faltas e o status do contrato.` */
    acoes.excluir(req, res);
});

module.exports = router;
