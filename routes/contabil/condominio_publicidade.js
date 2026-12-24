var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var condominio = require("../../controllers/contabil/condominio_publicidade");

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, as que a tela Condomínio e publicidade a receber escolhe no início e o mês atual. Exige 169.02 (403).` */
    condominio.opcoes(req, res);
});

router.get('/titulos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Títulos a receber que formam um dos valores da posição do mês. Até 2.000, do vencimento mais antigo; <code>ocultos</code> conta os que as permissões de Recebimentos não deixam ver. Exige 169.02 e 102.01 (403); 422 com os problemas dos filtros.<br><br><b>Exemplo</b>: <code>GET /contabil_condominio_publicidade/titulos?filiais=1,2&mes=2026-11&tipo=vencido</code>` */
    /* #swagger.parameters['filiais'] = { in: 'query', type: 'string', description: 'Empresas separadas por vírgula (só as liberadas).', example: '1,2' } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM; padrão: o atual).', example: '2026-11' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'total, vencido, a_vencer, antecipado ou vencido_12m.', example: 'vencido' } */
    condominio.titulos(req, res);
});

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Posição dos títulos a receber no fim do mês (hoje, no mês corrente), por empresa e no total, só leitura: total em aberto, vencido, a vencer, recebido antecipado (vence depois da posição e já estava pago) e vencido com competência nos 12 meses que terminam no mês. O vencido segue a regra de <code>GET /contabil_taxa_inadimplencia</code>. Exige 169.02 (403); 422 com a lista dos problemas dos filtros.<br><br><b>Exemplo</b>: <code>GET /contabil_condominio_publicidade?filiais=1,2&mes=2026-11</code>` */
    /* #swagger.parameters['filiais'] = { in: 'query', type: 'string', description: 'Empresas separadas por vírgula (só as liberadas).', example: '1,2' } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM; padrão: o atual).', example: '2026-11' } */
    condominio.index(req, res);
});

module.exports = router;
