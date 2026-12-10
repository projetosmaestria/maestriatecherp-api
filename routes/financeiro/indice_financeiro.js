var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var indice = require("../../controllers/financeiro/indice_financeiro");

/* GET índices */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os índices financeiros (percentual mês a mês usado para atualizar títulos a receber e reajustar aluguéis).
        Devolve também <code>parametro_atualizar_titulos</code> (S/N): os títulos a receber só são atualizados pelos índices com o
        parâmetro ATUALIZAR_TITULOS_INDICE_FINAN ligado.<br><br>
        <b>Exemplo</b>: <code>GET /indice_financeiro?situacao=ativos&texto=igp</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição (todas precisam aparecer) ou o código.', example: 'igp' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'ativos, inativos ou todos (padrão).', example: 'ativos' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /indice_financeiro/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'ultimo_mes,valor_ultimo_mes,titulos' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    indice.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de índices financeiros.` */
    indice.filtros(req, res);
});

/* GET índice */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um índice financeiro com os índices mensais (<code>meses</code>: mês AAAA-MM e percentual), do mais recente para o mais antigo.` */
    indice.read(req, res);
});

/* PUT índice */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o índice e os meses numa só gravação: meses com <code>codigo</code> são atualizados, sem código são incluídos e os que
        não vierem são excluídos. Descrição obrigatória (até 50) e sem repetir; mês sem repetir; percentual entre -100 e 100. Exige a permissão 066.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'IGP-M', ativo: 'S', meses: [{ codigo: 12, mes: '2026-10', valor: 0.45 }, { mes: '2026-11', valor: -0.12 }] } } */
    indice.update(req, res);
});

/* POST índice */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um índice financeiro com os meses (data de cadastro = hoje). Descrição obrigatória (até 50) e sem repetir;
        mês sem repetir; percentual entre -100 e 100. Exige a permissão 066.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'IGP-M', ativo: 'S', meses: [{ mes: '2026-10', valor: 0.45 }] } } */
    indice.create(req, res);
});

/* DELETE índice(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários índices (códigos separados por vírgula) com os meses, tudo ou nada: se algum for usado em títulos a
        receber, tipos de recebimento, locações ou reajustes de aluguel, responde 409 com a lista em <code>bloqueados</code> e nada é excluído
        (o caminho é inativar). Exige a permissão 066.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /indice_financeiro/3,4</code>` */
    indice.delete(req, res);
});

module.exports = router;
