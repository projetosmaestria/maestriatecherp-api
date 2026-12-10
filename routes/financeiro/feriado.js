var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var feriado = require("../../controllers/financeiro/feriado");

/* GET feriados */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os feriados (períodos por empresa, no banco do Pedagógico) das empresas liberadas ao usuário, do período inicial mais recente para o mais antigo.<br><br>
        <b>Exemplo</b>: <code>GET /feriado?data_inicial=2026-01-01&data_final=2026-12-31&situacao=ativos</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras na descrição ou na empresa (todas precisam aparecer), ou o código.', example: 'natal' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (filial).' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Feriados que terminam nesta data ou depois (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Feriados que começam nesta data ou antes (AAAA-MM-DD).' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'ativos (padrão), inativos ou todos.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'administrativos, pedagogicos (com turma ou marcados como pedagógicos) ou todos (padrão).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /feriado/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'dia_semana' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;periodo&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    feriado.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, empresas liberadas e filtros prontos do filtro avançado da listagem de feriados.` */
    feriado.filtros(req, res);
});

/* GET empresas liberadas (antes de /:id) */
router.get('/empresas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas (filiais) liberadas ao usuário, para o formulário e o filtro de feriados. Supervisor vê todas.` */
    feriado.empresas(req, res);
});

/* GET feriado */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um feriado (404 se não existir ou se a empresa dele não estiver liberada). <code>somente_desktop</code> = S para feriado do Pedagógico (com turma ou pedagógico), que a web não altera nem exclui.` */
    feriado.read(req, res);
});

/* PUT feriado */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o feriado. Empresa liberada, descrição (até 100) e período obrigatórios; fim igual ou depois do início; o mesmo período não repete na empresa. Feriado do Pedagógico responde 409 (só pelo desktop, que recalcula a pré-pauta). Exige a permissão 1026.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, descricao: 'Natal', data_inicial: '2026-12-25', data_final: '2026-12-25', administrativo: 'S', ativo: 'S' } } */
    feriado.update(req, res);
});

/* POST feriado */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um feriado (sem turma e não pedagógico, como o menu Financeiro do desktop). Empresa liberada, descrição (até 100) e período obrigatórios; fim igual ou depois do início; o mesmo período não repete na empresa. Exige a permissão 1026.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, descricao: 'Natal', data_inicial: '2026-12-25', data_final: '2026-12-25', administrativo: 'S', ativo: 'S' } } */
    feriado.create(req, res);
});

/* DELETE feriado(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários feriados (códigos separados por vírgula), tudo ou nada: se algum for do Pedagógico, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 1026.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /feriado/3,4</code>` */
    feriado.delete(req, res);
});

module.exports = router;
