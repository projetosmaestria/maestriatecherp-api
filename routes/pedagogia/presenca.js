const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/presenca_acoes');

/*
 * Rotas de Pedagogia > Turmas > Aluno x presença (controllers/pedagogia/cadastros/presencas.js no motor de cadastros e
 * controllers/pedagogia/presenca_acoes.js para as ações): cada aluno em cada aula com chamada lançada, das empresas
 * liberadas ao usuário (Liberação de filial). Justificar a falta e agendar reposição usam as rotas da pauta
 * (/pauta/:id/chamada/:controle/...). Permissões das Pautas de chamada: 1059.01 consultar, 1059.05 justificar falta e
 * contato efetuado (a exportação usa 1059.03 no SAX Web). Sem permissão: 403 com o caminho de liberação.
 */
const router = express.Router();
const c = () => cadastros.controlador('presencas');

router.get('/filtros', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Aluno x presença'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (empresas liberadas, cursos, turmas, disciplinas, professores, status de contrato, situação da presença) e filtros prontos do filtro avançado da tela Aluno x presença.` */
    c().filtros(req, res);
});

router.get('/opcoes', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Aluno x presença'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas da tela: <code>empresas</code> liberadas, <code>cursos</code>, <code>turmas</code>, <code>disciplinas</code>, <code>professores</code> das aulas lançadas, <code>status</code> de contrato (com a cor), <code>situacoes</code> (FALTA, JUSTIFICADA, REPOSICAO_AGENDADA, REPOSTA, FALTOU_REPOSICAO, PRESENTE) e <code>presencas</code> (FALTAS, PRESENCAS).` */
    c().opcoes(req, res);
});

router.put('/contato', verificarjwt, exigir('1059.05'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Aluno x presença'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Marca ou desmarca o contato efetuado das faltas: { controles: [código da linha da chamada], efetuado: S|N, observacao }. Até 500 por vez, todas ou nenhuma: linha inexistente ou de empresa não liberada responde 404; aluno presente na aula, 422 com a lista. Com observação (ao marcar), grava uma observação no histórico de cada aluno. Cada mudança fica no histórico da linha.` */
    acoes.contato(req, res);
});

router.get('/contrato/:contrato/frequencia', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Aluno x presença'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Frequência do contrato por turma e disciplina (aulas lançadas): aulas, presenças, faltas repostas (reposição com presença vale presença), faltas justificadas, faltas, percentual de frequência, primeira e última aula, aulas previstas e se a disciplina foi finalizada, mais o total. Com a permissão 1061.01 (Avaliações), cada disciplina traz também as avaliações com a nota do aluno, a média ponderada, as notas pendentes, os mínimos do curso e a situação (EM_ANDAMENTO, NOTAS_PENDENTES, APROVADO, REPROVADO_NOTA, REPROVADO_FREQUENCIA); sem ela, <code>notas_bloqueado</code> traz o aviso com o caminho de liberação. 404 se o contrato não tem aula lançada nas empresas liberadas.` */
    acoes.frequencia(req, res);
});

router.get('/', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Aluno x presença'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista cada aluno em cada aula com chamada lançada, das empresas liberadas: aula (data, hora, turma, curso, disciplina, professor), aluno e contrato, <code>situacao</code> (FALTA, JUSTIFICADA, REPOSICAO_AGENDADA, REPOSTA, FALTOU_REPOSICAO, PRESENTE), faltas seguidas, evasão, contato efetuado (S/N), status do contrato na data da aula e o atual (com a cor). Resposta { total, data }. Filtro avançado inválido: 422. Base sem o banco da Pedagogia: 503.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Aluno, turma, disciplina, professor, curso ou o número do contrato.' } */
    /* #swagger.parameters['presenca'] = { in: 'query', type: 'string', description: 'FALTAS ou PRESENCAS.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'FALTA, JUSTIFICADA, REPOSICAO_AGENDADA, REPOSTA, FALTOU_REPOSICAO ou PRESENTE.' } */
    /* #swagger.parameters['contato'] = { in: 'query', type: 'string', description: 'S (contato efetuado) ou N (pendente).' } */
    /* #swagger.parameters['faltas_min'] = { in: 'query', type: 'integer', description: 'Só com pelo menos estas faltas seguidas.' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa da turma.' } */
    /* #swagger.parameters['curso'] = { in: 'query', type: 'integer', description: 'Curso da turma.' } */
    /* #swagger.parameters['turma'] = { in: 'query', type: 'integer', description: 'Turma da aula.' } */
    /* #swagger.parameters['disciplina'] = { in: 'query', type: 'integer', description: 'Disciplina da aula.' } */
    /* #swagger.parameters['professor'] = { in: 'query', type: 'integer', description: 'Professor da aula.' } */
    /* #swagger.parameters['status'] = { in: 'query', type: 'integer', description: 'Status atual do contrato.' } */
    /* #swagger.parameters['data_de'] = { in: 'query', type: 'string', description: 'Aulas a partir desta data (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_ate'] = { in: 'query', type: 'string', description: 'Aulas até esta data (AAAA-MM-DD).' } */
    /* #swagger.parameters['contrato'] = { in: 'query', type: 'integer', description: 'Só deste contrato.' } */
    /* #swagger.parameters['aluno'] = { in: 'query', type: 'integer', description: 'Só deste aluno (cliente).' } */
    /* #swagger.parameters['pauta'] = { in: 'query', type: 'integer', description: 'Só desta aula (pauta).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /presenca/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data&quot;,&quot;ordem&quot;:&quot;desc&quot;}]. Padrão: aulas mais recentes primeiro e os alunos em ordem alfabética.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

router.get('/:id/resumo', verificarjwt, exigir('1059.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Aluno x presença'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da linha: os dados, os <code>contatos</code> (aluno, pai/mãe, cônjuge e responsável financeiro do contrato, com telefones e e-mail), a reposição desta falta, os conteúdos da aula e as últimas faltas do contrato. 404 se não existe, a aula não tem chamada ou é de empresa não liberada.` */
    c().resumo(req, res);
});

module.exports = router;
