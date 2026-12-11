var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tabela_irpf = require("../../controllers/imobiliaria/tabela_irpf");

/* GET tabelas do imposto de renda - pessoa física */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as tabelas do imposto de renda - pessoa física (tabela_irpf), com a situação da vigência (V vigente, F futura, E encerrada), a isenção, a maior alíquota e a quantidade de faixas.<br><br>
        <b>Exemplo</b>: <code>GET /tabela_irpf?situacao=V</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código, ano (tabelas com vigência no ano), data dd/mm/aaaa (tabela vigente na data) ou nome da situação.', example: '2025' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'V (vigente), F (futura) ou E (encerrada).', example: 'V' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /tabela_irpf/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'data_alteracao' } */
    /* #swagger.parameters['com_faixas'] = { in: 'query', type: 'string', description: '1 para devolver as faixas de cada tabela.', example: '1' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;vigencia_inicial&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    tabela_irpf.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de tabelas do imposto de renda.` */
    tabela_irpf.filtros(req, res);
});

/* GET tabela do imposto de renda */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma tabela do imposto de renda com a vigência, a dedução por dependente, as datas e as faixas.` */
    tabela_irpf.read(req, res);
});

/* PUT tabela do imposto de renda */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a vigência, a dedução por dependente e as faixas (a lista enviada substitui as faixas gravadas; o número da faixa é a posição). Mesmas regras da inclusão. Exige a permissão 447.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data_vigencia_inicial: '2025-05-01', data_vigencia_final: '2025-12-31', deducao_dependente: 189.59, faixas: [{ valor_inicial: 0, valor_final: 2428.80, aliquota: 0, deducao: 0 }, { valor_inicial: 2428.81, valor_final: 2826.65, aliquota: 7.5, deducao: 182.16 }] } } */
    tabela_irpf.update(req, res);
});

/* POST tabela do imposto de renda */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma tabela do imposto de renda: vigência sem coincidir com a de outra tabela, dedução por dependente maior que zero e faixas contínuas (cada uma começa 0,01 depois do fim da anterior); 422 com a lista dos problemas. Exige a permissão 447.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data_vigencia_inicial: '2026-01-01', data_vigencia_final: '2026-12-31', deducao_dependente: 189.59, faixas: [{ valor_inicial: 0, valor_final: 2428.80, aliquota: 0, deducao: 0 }, { valor_inicial: 2428.81, valor_final: 2826.65, aliquota: 7.5, deducao: 182.16 }] } } */
    tabela_irpf.create(req, res);
});

/* DELETE tabela(s) do imposto de renda */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias tabelas (códigos separados por vírgula) com as faixas, tudo ou nada: só tabelas com vigência futura; se alguma já estiver vigente ou encerrada, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 447.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /tabela_irpf/5,6</code>` */
    tabela_irpf.delete(req, res);
});

module.exports = router;
