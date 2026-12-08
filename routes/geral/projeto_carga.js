var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var carga = require("../../controllers/geral/projeto_carga");

router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Carga de trabalho (Projetos > Horas > Carga de trabalho): pessoa × semana (ou dia) com a capacidade e a carga (horas que faltam das tarefas abertas de todos os projetos, de hoje até o prazo; atrasadas em hoje), em minutos, com totais por pessoa e por coluna. Exige 1047.01.` */
        /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'AAAA-MM-DD (padrão: hoje; na semana, a segunda-feira).' } */
        /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'AAAA-MM-DD (padrão: 8 semanas ou 14 dias).' } */
        /* #swagger.parameters['escala'] = { in: 'query', type: 'string', description: 'semana (padrão) ou dia.' } */
        /* #swagger.parameters['colaborador'] = { in: 'query', type: 'string', description: 'Códigos separados por vírgula.' } */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa dos feriados da jornada.' } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Só as pessoas das tarefas do projeto (a carga continua de todos os projetos).' } */
	carga.index(req, res);
});

router.get('/detalhe', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Tarefas que formam a carga de um colaborador no período (horas no período, horas que faltam, prazo, atrasada). As tarefas dos projetos que o usuário não vê vêm somadas em <code>outros</code>, sem o nome. Exige 1047.01.` */
        /* #swagger.parameters['colaborador'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['inicio'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['fim'] = { in: 'query', type: 'string' } */
	carga.detalhe(req, res);
});

router.get('/empresas', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	carga.empresas(req, res);
});

module.exports = router;
