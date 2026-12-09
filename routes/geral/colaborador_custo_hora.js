var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var custo = require("../../controllers/geral/colaborador_custo_hora");

router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Custo/hora da equipe (Projetos > Horas > Custo/hora da equipe): uma linha por vigência, com <code>vigencia_inicio</code>, <code>vigencia_fim</code> (dia anterior à próxima), <code>vigente</code> e <code>futura</code> (S/N). Exige 1047.01.` */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Nome do colaborador, código ou observação.' } */
        /* #swagger.parameters['colaborador_id'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['vigente'] = { in: 'query', type: 'string', description: 'S = só a vigente hoje de cada colaborador.' } */
        /* #swagger.parameters['ativos'] = { in: 'query', type: 'string', description: '1 = só colaboradores ativos.' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (catálogo em GET /colaborador_custo_hora/filtros).' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (grid_preferencia/colaborador_custo_hora).' } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer' } */
	custo.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	custo.filtros(req, res);
});

router.get('/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Quantas horas já lançadas mudariam de custo com a vigência informada: <code>?colaborador_id&vigencia_inicio&custo_hora&id</code> → <code>{ lancamentos, horas, em_meses_fechados }</code> (os de meses fechados não mudam).` */
	custo.previa(req, res);
});

router.get('/colaborador/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Histórico de custo/hora do colaborador e a vigência de hoje.` */
	custo.doColaborador(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	custo.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Inclui uma vigência: <code>{ colaborador_id, vigencia_inicio, custo_hora, observacao, atualizar_apontamentos }</code>. Exige 1047.02. Com <code>atualizar_apontamentos</code> = 1, refaz o custo das horas já lançadas a partir da data (fora dos meses fechados). 422 com a lista (inclusive vigência repetida).` */
	custo.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	custo.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exclui uma ou mais vigências (códigos separados por vírgula). As horas lançadas guardam o custo copiado, salvo com <code>?atualizar_apontamentos=1</code>.` */
	custo.delete(req, res);
});

module.exports = router;
