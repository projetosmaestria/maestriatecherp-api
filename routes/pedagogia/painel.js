const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const painel = require('../../controllers/pedagogia/painel');

/*
 * Pedagogia > Dashboard, a tela inicial do módulo (controllers/pedagogia/painel.js). Sem permissão própria: cada bloco
 * segue a permissão da tela de origem e, sem ela, volta { bloqueado, mensagem }.
 */
const router = express.Router();

router.get('/painel', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Dashboard'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Números da tela inicial da Pedagogia, só das empresas liberadas ao usuário. Blocos: turmas (434.01: em andamento, a iniciar, alunos, ocupação, contratos por status, turmas com vagas e perto do término), chamadas (1059.01: aulas de hoje e próximas, chamadas atrasadas, evasão, frequência, faltas, faltas sem contato e reposições), avaliacoes (1061.01: média das notas do período) e extra (463.01: atividades extra classe). Bloco sem a permissão volta { bloqueado: true, mensagem }. Os números do período vêm com o valor do período de comparação ({ valor, anterior }). bi: link de BI do próprio usuário, ou null. 404: empresa não liberada; 422: filtro inválido; 503: base sem o banco da Pedagogia.` */
    /* #swagger.parameters['periodo'] = { in: 'query', type: 'string', description: 'mes (padrão), mes_anterior, 30d, ano ou personalizado (com data_inicial e data_final)' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Código da empresa (filial) liberada ao usuário' } */
    /* #swagger.parameters['curso'] = { in: 'query', type: 'integer', description: 'Código do curso (não vale nas atividades extra classe)' } */
    /* #swagger.parameters['professor'] = { in: 'query', type: 'integer', description: 'Código do professor (responsável, nas atividades extra classe)' } */
    /* #swagger.parameters['opcoes'] = { in: 'query', type: 'string', description: '1 = inclui as listas de cursos e professores dos filtros' } */
    painel.painel(req, res);
});

module.exports = router;
