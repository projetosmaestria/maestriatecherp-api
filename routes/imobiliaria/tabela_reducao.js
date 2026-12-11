var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tabela_reducao = require("../../controllers/imobiliaria/tabela_reducao");

/* GET tabelas de isenção e redução do IR mensal */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as tabelas de isenção e redução do IR mensal (tabela_reducao), com a situação da vigência (V vigente, F futura, E encerrada), o valor e o índice da redução, a renda até a qual a redução é total (1ª faixa) e parcial (última faixa), o desconto simplificado e a quantidade de faixas.<br><br>
        <b>Exemplo</b>: <code>GET /tabela_reducao?situacao=V</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código, ano (tabelas com vigência no ano), data dd/mm/aaaa (tabela vigente na data) ou nome da situação.', example: '2026' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'V (vigente), F (futura) ou E (encerrada).', example: 'V' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /tabela_reducao/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'data_alteracao' } */
    /* #swagger.parameters['com_faixas'] = { in: 'query', type: 'string', description: '1 para devolver as faixas de cada tabela.', example: '1' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;vigencia_inicial&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    tabela_reducao.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de tabelas de isenção e redução do IR.` */
    tabela_reducao.filtros(req, res);
});

/* GET tabela de redução do IR */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma tabela de isenção e redução do IR com a vigência, o valor e o índice da redução, as datas e as faixas (renda inicial, renda final e desconto simplificado).` */
    tabela_reducao.read(req, res);
});

/* PUT tabela de redução do IR */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a vigência, o valor e o índice da redução e as faixas (a lista enviada substitui as faixas gravadas; o número da faixa é a posição). Mesmas regras da inclusão. Exige a permissão 447.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data_vigencia_inicial: '2026-01-01', data_vigencia_final: '2026-12-31', valor_reducao: 978.62, indice_reducao: 0.133145, faixas: [{ renda_inicial: 0, renda_final: 5000, desconto_simplificado: 607.20 }, { renda_inicial: 5000.01, renda_final: 7350, desconto_simplificado: 607.20 }] } } */
    tabela_reducao.update(req, res);
});

/* POST tabela de redução do IR */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma tabela de isenção e redução do IR: vigência sem coincidir com a de outra tabela, valor da redução maior que zero, índice entre 0 e 1 (até 6 casas) e 1 ou 2 faixas contínuas (a 1ª começa em zero e a 2ª 0,01 depois do fim da 1ª) com desconto simplificado; 422 com a lista dos problemas. Exige a permissão 447.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data_vigencia_inicial: '2026-01-01', data_vigencia_final: '2026-12-31', valor_reducao: 978.62, indice_reducao: 0.133145, faixas: [{ renda_inicial: 0, renda_final: 5000, desconto_simplificado: 607.20 }, { renda_inicial: 5000.01, renda_final: 7350, desconto_simplificado: 607.20 }] } } */
    tabela_reducao.create(req, res);
});

/* DELETE tabela(s) de redução do IR */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias tabelas (códigos separados por vírgula) com as faixas, de qualquer vigência, como o desktop; se algum código não existir, nada é excluído (404). Exige a permissão 447.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /tabela_reducao/5,6</code>` */
    tabela_reducao.delete(req, res);
});

module.exports = router;
