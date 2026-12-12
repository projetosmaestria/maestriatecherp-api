var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var apuracao = require("../../controllers/contabil/apuracao_fiscal");

/* GET opções do relatório (antes de /) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, os tipos (entradas e saídas, entradas, saídas) e o período inicial (mês atual). Exige 1050.01 (403).` */
    apuracao.ncmOpcoes(req, res);
});

/* GET notas de um NCM + CFOP */
router.get('/notas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Notas da apuração por NCM que têm itens do NCM no CFOP, com a quantidade, o total, os descontos e o total com desconto de cada uma. Exige 1050.01 (403); 422 com os problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_apuracao_ncm/notas?filial=1&inicio=2026-11-01&fim=2026-11-30&tipo=S&ncm=7308.90.10&cfop=5.101</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', example: '2026-11-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', example: '2026-11-30' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'A (entradas e saídas) | E | S.', example: 'A' } */
    /* #swagger.parameters['ncm'] = { in: 'query', type: 'string', description: 'NCM como aparece na apuração (0 = produto sem NCM).', example: '7308.90.10' } */
    /* #swagger.parameters['cfop'] = { in: 'query', type: 'string', example: '5.101' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500.', example: 50 } */
    apuracao.ncmNotas(req, res);
});

/* GET apuração por NCM */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Apuração por NCM (SAX desktop: Apuração do NCM): itens das notas da empresa no período (não canceladas, série que gera livro fiscal, pela data de saída/entrada) somados por NCM do produto e CFOP do item: quantidade, total, descontos e total com desconto. Em "Entradas e saídas" (A) as saídas somam e as entradas subtraem. Devolve todas as linhas e os totais. Exige 1050.01 (403); 422 com os problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_apuracao_ncm?filial=1&inicio=2026-11-01&fim=2026-11-30&tipo=S</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (liberada ao usuário).', example: 1 } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Data inicial (AAAA-MM-DD).', example: '2026-11-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Data final (AAAA-MM-DD).', example: '2026-11-30' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'A (entradas e saídas) | E | S.', example: 'A' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Início do NCM ou do CFOP, ou palavras da descrição do NCM.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'ncm | cfop | quantidade | total (ou JSON [{campo, ordem}]).', example: 'ncm' } */
    apuracao.ncm(req, res);
});

module.exports = router;
