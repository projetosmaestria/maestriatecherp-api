const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/pauta_acoes');

/*
 * Rotas de Pedagogia > Pautas de chamada (controllers/pedagogia/cadastros/pautas.js no motor de cadastros e
 * controllers/pedagogia/pauta_acoes.js para a chamada). As aulas (pré-pautas) nascem do horário da turma; aqui só se
 * consulta, lança, altera e exclui a chamada. Só as aulas das empresas liberadas ao usuário (Liberação de filial).
 * Permissões: 1059 (.01 Consultar, .02 Lançar chamada, .03 Relatórios, .04 Finalizar/estornar disciplina, .05 Justificar
 * falta, .06 Agendar/excluir reposição), 180.01 Excluir chamadas, 181.01 Alterar chamadas, 183.01 Alterar a data da
 * aula; observações do aluno: 001.19 e 001.20. Sem permissão: 403 com o caminho de liberação.
 */
const router = express.Router();
const c = () => cadastros.controlador('pautas');

router.get('/filtros', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (empresas liberadas, cursos, turmas, disciplinas, professores) e filtros prontos do filtro avançado da listagem de pautas de chamada.` */
    c().filtros(req, res);
});

router.get('/opcoes', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas da tela de pautas: <code>empresas</code> liberadas, <code>cursos</code>, <code>turmas</code> das empresas liberadas, <code>disciplinas</code>, <code>professores</code> e <code>situacoes</code> (LANCADA, PREVISTA).` */
    c().opcoes(req, res);
});

router.get('/relatorio/evasao', verificarjwt, exigir('1059.03'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Relatório de evasão: por turma, as aulas lançadas com os alunos frequentes e a diferença para a aula anterior (negativo = perda de alunos), totais de perda e ganho, e os alunos em evasão (faltas seguidas no limite do parâmetro do Pedagógico) na última chamada. Filtros: empresa, curso, turma, disciplina, professor, data_de, data_ate (AAAA-MM-DD).` */
    acoes.relatorioEvasao(req, res);
});

router.get('/relatorio/pauta/:turma', verificarjwt, exigir('1059.03'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Pauta da turma para imprimir: aulas (data, disciplina, professor, conteúdos, diário) e alunos com a marca de cada aula (P presente, F falta, J falta justificada, R falta reposta) e o percentual de presença. Filtros: disciplina, data_de, data_ate e previstas=S para incluir as aulas ainda sem chamada (colunas em branco). 404 se a turma não existe ou é de empresa não liberada.` */
    acoes.relatorioPauta(req, res);
});

router.get('/reposicao/:reposicao', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados da guia de reposição: aluno, contrato, aula perdida (turma, disciplina, data, conteúdos) e a reposição (onde, quando, professor, sala, justificativa).` */
    acoes.guiaReposicao(req, res);
});

router.get('/contrato/:contrato/status', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Histórico de status do contrato do aluno (data, hora, usuário e status), mais recentes primeiro, até 200.` */
    acoes.historicoStatus(req, res);
});

router.post('/aluno/:cliente/observacoes', verificarjwt, exigir('001.19'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Registra uma observação no histórico do aluno (cliente), a mesma lista dos históricos do cadastro de clientes: { mensagem }.` */
    acoes.incluirObservacao(req, res);
});

router.delete('/aluno/:cliente/observacoes/:obs', verificarjwt, exigir('001.20'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma observação do histórico do aluno. Registro automático do sistema (ex.: reposição) não pode ser excluído (422).` */
    acoes.excluirObservacao(req, res);
});

router.get('/', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as aulas (pautas lançadas e previstas) das turmas das empresas liberadas ao usuário, com data, hora, turma, curso, disciplina, professor, situação, alunos, presentes, faltas, % de presença, frequentes e evasão. Resposta { total, data }. Filtro avançado inválido: 422. Base sem o banco da Pedagogia: 503.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Turma, curso, disciplina (nome ou sigla), professor ou o código da aula.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'LANCADA ou PREVISTA.' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Só as aulas das turmas desta empresa.' } */
    /* #swagger.parameters['curso'] = { in: 'query', type: 'integer', description: 'Só as aulas deste curso.' } */
    /* #swagger.parameters['turma'] = { in: 'query', type: 'integer', description: 'Só as aulas desta turma.' } */
    /* #swagger.parameters['disciplina'] = { in: 'query', type: 'integer', description: 'Só as aulas desta disciplina.' } */
    /* #swagger.parameters['professor'] = { in: 'query', type: 'integer', description: 'Só as aulas deste professor.' } */
    /* #swagger.parameters['data_de'] = { in: 'query', type: 'string', description: 'Aulas a partir desta data (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_ate'] = { in: 'query', type: 'string', description: 'Aulas até esta data (AAAA-MM-DD).' } */
    /* #swagger.parameters['contrato'] = { in: 'query', type: 'integer', description: 'Só as aulas com este contrato na chamada.' } */
    /* #swagger.parameters['aluno'] = { in: 'query', type: 'integer', description: 'Só as aulas com este aluno (cliente) na chamada.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /pauta/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data&quot;,&quot;ordem&quot;:&quot;desc&quot;}]. Padrão: as mais recentes primeiro.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

router.get('/:id/resumo', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da aula na listagem: os dados, os alunos da chamada (presença, justificativa, status e reposição), os conteúdos dados e o diário de classe. 404 se não existe ou é de empresa não liberada.` */
    c().resumo(req, res);
});

router.get('/:id/lancamento', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados para lançar ou alterar a chamada: a aula, os alunos (na aula prevista, os contratos na turma na data, com status que aparece na pauta e disciplina não finalizada; na lançada, os gravados e os que passaram a entrar, com novo = S), os conteúdos programáticos da disciplina (nesta = S se dado nesta aula, dado_em = última aula da turma em que foi dado), as reposições agendadas para esta turma no dia e as <code>permissoes</code> (alterar_data 183.01, lancar 1059.02, alterar 181.01).` */
    acoes.lancamento(req, res);
});

router.put('/:id/chamada', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lança (1059.02) ou altera (181.01) a chamada da aula numa transação só: { data, professor, justificativa_professor (obrigatória ao trocar o professor, até 100), diario, presencas: [{ contrato, presente: S|N }] (todos os alunos), conteudos: [código], reposicoes: [{ reposicao, presente: S|N }] (reposições do dia nesta turma), finalizar_disciplina, apagar_previstas }. Mudar a data exige 183.01 e não pode ser depois de hoje. Precisa de ao menos um conteúdo ou do diário. Refaz faltas seguidas, evasão e status dos contratos (falta justificada não conta, reposição com presença vale presença), frequentes e evasão da turma e o status da turma. Resposta com <code>mudancas_status</code> dos contratos e <code>status_turma</code>. 422 com a lista dos problemas.` */
    acoes.gravarChamada(req, res);
});

router.delete('/:id/chamada', verificarjwt, exigir('180.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui a chamada: apaga presenças, conteúdos e as reposições das faltas da aula, e a aula volta a prevista; faltas e status dos contratos são refeitos. 422 se a aula não tem chamada ou a disciplina está finalizada.` */
    acoes.excluirChamada(req, res);
});

router.post('/:id/disciplina/finalizar', verificarjwt, exigir('1059.04'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Finaliza a disciplina da aula na turma (precisa de ao menos uma aula dela lançada): { apagar_previstas } refaz a pré-pauta sem as aulas previstas restantes dessa disciplina. Atualiza o status da turma.` */
    acoes.finalizarDisciplina(req, res);
});

router.post('/:id/disciplina/estornar', verificarjwt, exigir('1059.04'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna a finalização da disciplina na turma e refaz a pré-pauta (as aulas previstas da disciplina voltam).` */
    acoes.estornarDisciplina(req, res);
});

router.get('/:id/turmas_reposicao', verificarjwt, exigir('1059.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Onde repor a aula: { turmas: do mesmo curso (empresas liberadas, não encerradas), com a próxima aula prevista da mesma disciplina, os dias de aula e o <code>bloqueio</code> quando não podem receber (status fora dos parâmetros 01/02 do Pedagógico ou a aula perdida já dada); salas: das empresas liberadas, as da empresa da aula primeiro }.` */
    acoes.turmasReposicao(req, res);
});

router.put('/:id/chamada/:controle/justificativa', verificarjwt, exigir('1059.05'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Justifica a falta do aluno (linha da chamada): { justificativa } até 100 caracteres. Falta justificada não conta para as faltas seguidas nem para o status. 422 se o aluno está presente ou a falta tem reposição.` */
    acoes.justificar(req, res);
});

router.delete('/:id/chamada/:controle/justificativa', verificarjwt, exigir('1059.05'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retira a justificativa da falta; faltas e status do contrato são refeitos.` */
    acoes.retirarJustificativa(req, res);
});

router.post('/:id/chamada/:controle/reposicao', verificarjwt, exigir('1059.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Agenda a reposição da falta: { tipo: OUTRA_TURMA|DIA_ESPECIAL, turma (em outra turma: mesmo curso), data, hora_inicio, hora_fim, professor, sala, justificativa }. Em outra turma: mesmo curso, status que recebe reposição (parâmetros 01/02 do Pedagógico) e sem ter dado a aula perdida; professor, sala e horário vêm do horário da turma no dia quando não informados. A data não pode ser antes da aula perdida. Registra no histórico do aluno. Resposta com <code>avisos</code> de agenda (professor ou sala ocupados, não bloqueia). 409 se já tem reposição; 422 com a lista dos problemas (inclusive falta justificada).` */
    acoes.agendarReposicao(req, res);
});

router.put('/:id/chamada/:controle/reposicao', verificarjwt, exigir('1059.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Presença do aluno na reposição: { presente: S|N|vazio }, só a partir do dia da reposição. Reposição com presença vale como presença; faltas e status do contrato são refeitos.` */
    acoes.presencaReposicao(req, res);
});

router.delete('/:id/chamada/:controle/reposicao', verificarjwt, exigir('1059.06'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Pautas de chamada'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui a reposição da falta e registra no histórico do aluno; faltas e status do contrato são refeitos.` */
    acoes.excluirReposicao(req, res);
});

module.exports = router;
