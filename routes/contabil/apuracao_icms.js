var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var apuracao = require("../../controllers/contabil/apuracao_fiscal");

/* GET opções do relatório (antes de /) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário e a competência inicial (mês anterior). Exige 313.01 (403).` */
    apuracao.icmsOpcoes(req, res);
});

/* GET notas de um CFOP */
router.get('/notas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Notas da apuração do ICMS que têm valores no CFOP, com número, série, datas, cliente/fornecedor, valor contábil, base, imposto, isentas e outras de cada uma. Exige 313.01 (403); 422 com os problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_apuracao_icms/notas?filial=1&competencia=2026-11&cfop=5.102&limit=50</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (liberada ao usuário).', example: 1 } */
    /* #swagger.parameters['competencia'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM).', example: '2026-11' } */
    /* #swagger.parameters['cfop'] = { in: 'query', type: 'string', description: 'CFOP como aparece na apuração (vazio = sem CFOP).', example: '5.102' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500.', example: 50 } */
    apuracao.icmsNotas(req, res);
});

/* GET apuração do ICMS */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Registro de apuração do ICMS da competência (SAX desktop: Apuração de ICMS): notas da empresa não canceladas, de série que gera livro fiscal, pela data de saída/entrada, somadas por CFOP em entradas (1, 2, 3) e saídas (5, 6, 7), com valor contábil, base de cálculo, imposto, isentas ou não tributadas e outras; subtotais por grupo, totais, créditos, débitos e saldo. Itens sem os impostos por item recebem o rateio da base e do ICMS da nota (<code>notas_rateadas</code>). Exige 313.01 (403); 422 com os problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_apuracao_icms?filial=1&competencia=2026-11&livro=12</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (liberada ao usuário).', example: 1 } */
    /* #swagger.parameters['competencia'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM), até o mês atual.', example: '2026-11' } */
    /* #swagger.parameters['livro'] = { in: 'query', type: 'integer', description: 'Número do livro (só vai no cabeçalho).', example: 12 } */
    apuracao.icms(req, res);
});

module.exports = router;
