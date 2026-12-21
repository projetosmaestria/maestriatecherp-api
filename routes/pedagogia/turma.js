const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/turma_acoes');

/*
 * Rotas de Pedagogia > Turmas (controllers/pedagogia/cadastros/turmas.js no motor de cadastros e
 * controllers/pedagogia/turma_acoes.js para as ações). As consultas (GET) não exigem permissão (outras telas escolhem
 * turmas), mas só mostram as turmas das empresas liberadas ao usuário (Liberação de filial). Gravações conferem a
 * permissão 434 (.02 Inserir, .03 Alterar, .04 Excluir, .06 Recalcular pré-pauta, .07 Adicionar aluno, .08 Criar turma
 * a partir desta, .09 Trocar professor/sala, .10 Adicionar pré-pauta) e respondem 403 com o caminho de liberação; trocar
 * o status da turma exige também a 182.01 (422 com o caminho).
 */
const router = express.Router();
const c = () => cadastros.controlador('turmas');

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (empresas liberadas, cursos, pacotes, status de turma, salas, dias) e filtros prontos do filtro avançado da listagem de turmas.` */
    c().filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas da tela de turmas: <code>empresas</code> liberadas, <code>cursos</code>, <code>pacotes</code> de cada curso, <code>subpacotes</code>, <code>status</code> de turma (com <code>oculto</code> = "não exibir na consulta"), <code>salas</code> das empresas liberadas, <code>dias</code> da semana, <code>status_inicial</code> por empresa (parâmetro do Pedagógico), <code>pode_alterar_status</code> (182.01) e <code>integracao_saxweb</code>.` */
    c().opcoes(req, res);
});

router.post('/conflitos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Confere, antes de gravar, se a sala ou o professor de cada horário já está em outra turma em andamento no mesmo dia e hora: { codigo (turma atual, opcional), horarios: [{ dia, inicio, fim, sala, professor }] } → { avisos: [texto] }. Só aviso: a gravação não é bloqueada.` */
    acoes.verConflitos(req, res);
});

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as turmas das empresas liberadas ao usuário, com curso, pacote, empresa, status, datas de início e término, andamento (A_INICIAR, EM_ANDAMENTO, ENCERRADA), alunos ativos, aulas previstas e lançadas, próxima aula, dias e professores. Resposta { total, data }. Filtro avançado inválido: 422. Base sem o banco da Pedagogia: 503.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Nome da turma, curso (nome ou sigla), observações ou o código.' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Só as turmas desta empresa.' } */
    /* #swagger.parameters['curso'] = { in: 'query', type: 'integer', description: 'Só as turmas deste curso.' } */
    /* #swagger.parameters['status'] = { in: 'query', type: 'integer', description: 'Só as turmas deste status.' } */
    /* #swagger.parameters['andamento'] = { in: 'query', type: 'string', description: 'A_INICIAR, EM_ANDAMENTO ou ENCERRADA.' } */
    /* #swagger.parameters['ocultos'] = { in: 'query', type: 'string', description: 'N tira as turmas de status marcado como &quot;não exibir na consulta de turmas&quot; (padrão da tela); S ou vazio mostra todas.' } */
    /* #swagger.parameters['professor'] = { in: 'query', type: 'integer', description: 'Só as turmas com este professor em algum horário.' } */
    /* #swagger.parameters['sala'] = { in: 'query', type: 'integer', description: 'Só as turmas com esta sala em algum horário.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /turma/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}]. Padrão: as que começam por último primeiro.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da turma na listagem: os dados, os horários, os alunos ativos (<code>alunos</code>) e as próximas aulas previstas (<code>proximas</code>). 404 se não existe ou é de empresa não liberada.` */
    c().resumo(req, res);
});

router.get('/:id/aulas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Aulas da turma: pré-pautas e pautas (data, hora, tempo, disciplina, professor, <code>lancada</code>, <code>manual</code>, <code>com_chamada</code>) e os períodos sem aula justificados só para a turma (<code>feriados</code>).` */
    acoes.aulas(req, res);
});

router.get('/:id/alunos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Alunos da turma (contratos), com a situação na turma (ATIVO, REMOVIDO, TRANSFERIDO), o status do contrato, a justificativa e as datas de entrada e saída. Resposta { capacidade, ativos, alunos }.` */
    acoes.alunos(req, res);
});

router.get('/:id/contratos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Contratos do curso da turma que não estão ativos nela (para incluir aluno). Sem texto, os mais recentes; com texto, por nome do aluno, CPF ou número do contrato (até 50).` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Nome do aluno, CPF ou número do contrato.' } */
    acoes.contratos(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Turma pelo código, com os horários. 404 se não existe ou é de empresa não liberada ao usuário.` */
    c().read(req, res);
});

router.post('/', verificarjwt, exigir('434.02'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui uma turma: { descricao (até 100, única sem diferenciar maiúsculas), empresa (liberada), curso, pacote (do curso, quando ele tem pacotes), status (vazio = status inicial da empresa; outro exige 182.01), capacidade (0 = sem limite), permitir_matricula (S/N), data_inicio (AAAA-MM-DD), obs, id_saxweb (só com a integração), horarios: [{ dia (DOMINGO ... SABADO), inicio, fim (HH:MM), sala (da empresa da turma), professor, subpacote (0 = sem) }] }. Gera as pré-pautas na mesma transação e devolve <code>pre_pauta</code> { geradas, termino } e <code>avisos</code> (conflitos de sala/professor). 422 com a lista de problemas (ou quando a carga não cabe em 2 anos); 403 sem a 434.02.` */
    c().create(req, res);
});

router.put('/:id', verificarjwt, exigir('434.03'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a turma (mesmo corpo da inclusão). Mudando a data de início, o curso, o pacote ou os horários, as pré-pautas automáticas são geradas de novo (as lançadas, com chamada e manuais ficam). Trocar o status exige 182.01. 404, 422, 403 sem a 434.03; auditoria com o antes e o depois.` */
    c().update(req, res);
});

router.delete('/:id', verificarjwt, exigir('434.04'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias turmas (ex.: <code>DELETE /turma/3,7</code>). Tudo ou nada: turma com pauta lançada, com chamada ou manual, alunos, avaliações, reposições ou turmas criadas a partir dela responde 409 com os vínculos. Sem uso, as pré-pautas automáticas, os horários e os períodos sem aula da turma saem junto. 403 sem a 434.04.` */
    c().delete(req, res);
});

router.post('/:id/recalcular', verificarjwt, exigir('434.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera de novo as pré-pautas automáticas da turma (as lançadas, com chamada e manuais ficam) e grava o término (data da última aula). Feriados: os pedagógicos da empresa da turma e os da própria turma. 422 quando falta horário ou a carga não cabe em 2 anos; 403 sem a 434.06.` */
    acoes.recalcular(req, res);
});

router.post('/:id/justificar', verificarjwt, exigir('434.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Justifica um dia (ou período) sem aula só desta turma: { inicio, fim, descricao (motivo, até 100) }. Grava um feriado pedagógico da turma e recalcula a pré-pauta. 409 quando o período tem aula lançada ou com chamada; 422 com os problemas; 403 sem a 434.06.` */
    acoes.justificar(req, res);
});

router.post('/:id/pre_pauta', verificarjwt, exigir('434.10'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui uma pré-pauta manual (aula a mais, que o recálculo não apaga): { data, hora (HH:MM), tempo (HH:MM), disciplina (do curso da turma), professor }. 422 com os problemas; 403 sem a 434.10.` */
    acoes.prePautaManual(req, res);
});

router.post('/:id/alunos', verificarjwt, exigir('434.07'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui o aluno (contrato do curso da turma): { contrato, confirmar }. Aluno removido volta para a turma (o transferido entra de novo). Turma com "Permitir matrículas" = Não: 422. Capacidade completa: 409 com <code>precisa_confirmar</code> (repita com confirmar = true). Já ativo na turma: 409. 403 sem a 434.07.` */
    acoes.adicionarAluno(req, res);
});

router.delete('/:id/alunos/:contrato', verificarjwt, exigir('434.07'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Remove o aluno da turma (fica como removido, com a justificativa e a data): corpo { justificativa, data (AAAA-MM-DD, padrão hoje) }. 404 se o aluno não está ativo na turma; 422 sem justificativa; 403 sem a 434.07.` */
    acoes.removerAluno(req, res);
});

router.put('/:id/professor_sala', verificarjwt, exigir('434.09'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Troca o professor e/ou a sala de horários da turma: { trocas: [{ horario (código do horário), professor, sala }], a_partir_de (AAAA-MM-DD, opcional) }. O professor muda também nas pré-pautas daquele horário ainda não lançadas e sem chamada (a partir da data, quando informada); as aulas lançadas ficam com o professor que deu a aula. Devolve os <code>avisos</code> de conflito. 403 sem a 434.09.` */
    acoes.trocarProfessorSala(req, res);
});

router.post('/:id/copia', verificarjwt, exigir('434.08'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Turmas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cria uma turma a partir desta: { descricao (nome novo, único), data_inicio, levar_alunos (padrão sim: os alunos ativos ficam nas duas turmas) }. Copia curso, pacote, empresa, capacidade, observações e horários; status inicial da empresa; gera a pré-pauta nova. 422 com os problemas; 403 sem a 434.08.` */
    acoes.copia(req, res);
});

module.exports = router;
