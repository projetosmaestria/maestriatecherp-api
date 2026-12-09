var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var jornada = require("../../controllers/geral/colaborador_jornada");

router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Capacidade da equipe (Projetos > Horas > Capacidade da equipe): jornada semanal por colaborador (<code>dias</code> em minutos, <code>resumo</code>, <code>horas_semana</code>), empresa dos feriados e ausências futuras; devolve também a <code>jornada_padrao</code> (parâmetro) de quem não tem jornada. Exige 1047.01.` */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['ativos'] = { in: 'query', type: 'string', description: '1 = só colaboradores ativos.' } */
        /* #swagger.parameters['ausentes'] = { in: 'query', type: 'string', description: 'S = só quem está ausente hoje.' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (catálogo em GET /colaborador_jornada/filtros).' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (grid_preferencia/colaborador_jornada).' } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer' } */
	jornada.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	jornada.filtros(req, res);
});

router.get('/empresas', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	jornada.empresas(req, res);
});

router.get('/colaborador/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Jornada (null = jornada padrão), ausências (futuras e do último ano) e férias do Controle de férias de um colaborador.` */
	jornada.doColaborador(req, res);
});

router.post('/ausencia', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Inclui uma ausência: <code>{ colaborador_id, inicio, fim, tipo: F|A|T|O, dia_inteiro, horas_dia, motivo }</code>. Exige 1047.02. 422 com a lista (inclusive período sobreposto).` */
	jornada.criarAusencia(req, res);
});

router.put('/ausencia/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	jornada.alterarAusencia(req, res);
});

router.delete('/ausencia/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	jornada.excluirAusencia(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	jornada.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Inclui a jornada: <code>{ colaborador_id, dias: { seg, ter, qua, qui, sex, sab, dom } (horas: 8, 8:30, 4h), empresa_feriados, observacao }</code>. Uma por colaborador. Exige 1047.02.` */
	jornada.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	jornada.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exclui jornadas (códigos separados por vírgula): o colaborador volta à jornada padrão; as ausências ficam.` */
	jornada.delete(req, res);
});

module.exports = router;
