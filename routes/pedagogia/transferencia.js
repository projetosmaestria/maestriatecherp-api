const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/transferencia_acoes');

/*
 * Rotas de Pedagogia > Turmas > Transferências (controllers/pedagogia/cadastros/transferencias.js no motor de cadastros e
 * controllers/pedagogia/transferencia_acoes.js). Só as transferências das turmas de origem das empresas liberadas ao
 * usuário (Liberação de filial). Permissão 1062 - Transferências: .01 consultar, .02 transferir, .03 alterar a
 * observação, .04 desfazer, .05 relatórios (termo e exportação). Sem permissão: 403 com o caminho de liberação.
 */
const router = express.Router();
const c = () => cadastros.controlador('transferencias');

router.get('/filtros', verificarjwt, exigir('1062.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (empresas liberadas, cursos, turmas, status do contrato, situação na turma de destino) e filtros prontos do filtro avançado da listagem de transferências.` */
    c().filtros(req, res);
});

router.get('/opcoes', verificarjwt, exigir('1062.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas da tela de transferências: <code>empresas</code> liberadas, <code>cursos</code>, <code>turmas</code> (das empresas liberadas, com o curso e se está encerrada) e <code>status</code> de contrato.` */
    c().opcoes(req, res);
});

router.get('/contratos', verificarjwt, exigir('1062.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca do aluno a transferir: contratos ativos em alguma turma das empresas liberadas (nome, CPF, turmas em que está). Sem texto, os mais recentes; com texto, em ordem alfabética. Resposta { total, data }.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Nome do aluno, turma ou número do contrato.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 50 (padrão 20).' } */
    acoes.contratos(req, res);
});

router.get('/origens', verificarjwt, exigir('1062.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `O aluno do contrato e as turmas em que ele está ativo (<code>origens</code>: linha do aluno na turma em <code>controle</code>, turma, curso, pacote, entrada, última aula lançada e horários). 404 se o contrato não existe ou não está em turma das empresas liberadas.` */
    /* #swagger.parameters['contrato'] = { in: 'query', type: 'integer', required: true, description: 'Contrato.' } */
    acoes.origens(req, res);
});

router.get('/destinos', verificarjwt, exigir('1062.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Turmas que podem receber o aluno: mesmo curso e pacote da origem, não encerradas na data, aceitando matrícula, das empresas liberadas e sem o aluno ativo nelas. Cada uma com horários, última aula lançada (e a diferença de aulas para a origem), alunos e capacidade (<code>lotada</code>), se está no status inicial do parâmetro e quantas aulas já lançadas a partir da data (<code>lancadas_apos</code>). Com <code>dif_aulas</code>, só as turmas a até N aulas da origem (as do status "Status da turma no início" sempre entram).` */
    /* #swagger.parameters['controle'] = { in: 'query', type: 'integer', required: true, description: 'Linha do aluno na turma de origem (GET /origens).' } */
    /* #swagger.parameters['data'] = { in: 'query', type: 'string', description: 'Data da transferência (AAAA-MM-DD); padrão hoje.' } */
    /* #swagger.parameters['dif_aulas'] = { in: 'query', type: 'integer', description: 'Diferença máxima de aulas para a origem (0 = todas).' } */
    acoes.destinos(req, res);
});

router.get('/', verificarjwt, exigir('1062.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as transferências de alunos entre turmas (das turmas de origem das empresas liberadas): aluno e contrato, curso, turma de origem e de destino, data, observação e a situação do aluno na turma de destino (<code>situacao_destino</code>: ATIVO, TRANSFERIDO, REMOVIDO ou FORA). Alunos removidos de turma não entram. Resposta { total, data }. Filtro avançado inválido: 422.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Aluno, turmas, curso, observação ou número do contrato.' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa da turma de origem.' } */
    /* #swagger.parameters['curso'] = { in: 'query', type: 'integer', description: 'Curso.' } */
    /* #swagger.parameters['turma_origem'] = { in: 'query', type: 'integer', description: 'Turma de origem.' } */
    /* #swagger.parameters['turma_destino'] = { in: 'query', type: 'integer', description: 'Turma de destino.' } */
    /* #swagger.parameters['turma'] = { in: 'query', type: 'integer', description: 'Turma de origem ou de destino.' } */
    /* #swagger.parameters['contrato'] = { in: 'query', type: 'integer', description: 'Contrato.' } */
    /* #swagger.parameters['data_de'] = { in: 'query', type: 'string', description: 'Transferências a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_ate'] = { in: 'query', type: 'string', description: 'Transferências até (AAAA-MM-DD).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /turma_transferencia/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_&lt;chave&gt;).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data&quot;,&quot;ordem&quot;:&quot;desc&quot;}]. Padrão: mais recentes primeiro.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

router.get('/:id/resumo', verificarjwt, exigir('1062.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da transferência: os dados, os horários da turma de destino, quem transferiu pelo SAX Web e se dá para desfazer (<code>pode_desfazer</code> e <code>impedimentos_desfazer</code>). 404 se não existe ou é de turma de empresa não liberada.` */
    c().resumo(req, res);
});

router.get('/:id/termo', verificarjwt, exigir('1062.05'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do "Termo aditivo de transferência ao contrato": a empresa da turma de origem, o aluno, o contratante (responsável financeiro do contrato ou o próprio aluno), as turmas, o curso e a data. 404 se não existe ou é de turma de empresa não liberada; 403 sem a permissão 1062.05.` */
    acoes.termo(req, res);
});

router.get('/:id', verificarjwt, exigir('1062.01'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Transferência pelo número (a linha do aluno na turma de origem). 404 se não existe ou é de turma de empresa não liberada.` */
    c().read(req, res);
});

router.post('/', verificarjwt, exigir('1062.02'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Transfere o aluno: { controle (linha do aluno na turma de origem, de GET /origens), destino (turma), data (AAAA-MM-DD, padrão hoje; não futura, não antes da entrada na origem nem do início da turma de destino já iniciada), obs (motivo, obrigatório, até 5.000), confirmar }. A turma de destino é do mesmo curso e pacote, não encerrada e aceita matrícula. Turma lotada: 409 com <code>precisa_confirmar</code> (reenvie com confirmar). Numa transação: fecha a origem e põe o aluno no destino; <code>avisos</code> quando o destino já tem aulas lançadas a partir da data. 422 com todos os problemas; 403 sem a permissão 1062.02; log na transferência e nas duas turmas.` */
    acoes.transferir(req, res);
});

router.put('/:id', verificarjwt, exigir('1062.03'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a observação (motivo) da transferência: { obs } (obrigatória, até 5.000). 404 se não existe ou é de turma de empresa não liberada; 422 sem a observação; 403 sem a permissão 1062.03; log com o antes e o depois.` */
    c().update(req, res);
});

router.delete('/:id', verificarjwt, exigir('1062.04'), (req, res) => {
    /* #swagger.tags = ['Pedagogia - Transferências'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Desfaz uma ou várias transferências (ex.: <code>DELETE /turma_transferencia/3,7</code>): o aluno volta a ficar ativo na turma de origem e sai da de destino. Tudo ou nada: só enquanto o aluno está ativo no destino, sem chamada, nota nem reposição lá; senão 409 com o que impede (<code>bloqueados</code>). 403 sem a permissão 1062.04; log na transferência e nas duas turmas.` */
    acoes.desfazer(req, res);
});

module.exports = router;
