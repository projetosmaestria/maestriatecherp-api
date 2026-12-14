var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var movimento = require("../../controllers/contabil/movimento_inventario");

/* GET opções do relatório */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário (com as casas decimais da quantidade), tipos de produto, unidades e situações do relatório de movimentação de produtos do inventário. Permissão 096.05.` */
    movimento.opcoes(req, res);
});

/* GET notas de um produto */
router.get('/notas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Notas fiscais de um produto que contam para o inventário (série que gera estoque, CFOP marcado para o inventário, item não cancelado), do dia seguinte ao último inventário encerrado da empresa até a data, com a quantidade com sinal, o custo fiscal gravado e o saldo acumulado a partir da quantidade do inventário. Permissão 096.05.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_movimento_inventario/notas?filial=1&data=2026-12-10&produto=233</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true, description: 'Empresa (só as liberadas ao usuário).', example: 1 } */
    /* #swagger.parameters['data'] = { in: 'query', type: 'string', required: true, description: 'Movimentos até (AAAA-MM-DD, até hoje).', example: '2026-12-10' } */
    /* #swagger.parameters['produto'] = { in: 'query', type: 'integer', required: true, description: 'Produto.', example: 233 } */
    /* #swagger.parameters['unidade'] = { in: 'query', type: 'string', description: 'entrada (padrão) ou saida: unidade das quantidades.' } */
    movimento.notas(req, res);
});

/* GET produtos do relatório */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Movimentação de produtos do inventário (desktop RelMov_Inventario): para cada produto, a quantidade no último inventário encerrado da empresa antes da data, as entradas e as saídas das notas do período que contam para o inventário e o saldo. Paginado; limit=0 devolve todos e com_notas=1 acrescenta as notas de cada produto (movimentos, com o saldo acumulado). Permissão 096.05.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_movimento_inventario?filial=1&data=2026-12-10&tipos=0,1</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true, description: 'Empresa (só as liberadas ao usuário).', example: 1 } */
    /* #swagger.parameters['data'] = { in: 'query', type: 'string', required: true, description: 'Movimentos até (AAAA-MM-DD, até hoje).', example: '2026-12-10' } */
    /* #swagger.parameters['produto'] = { in: 'query', type: 'integer', description: 'Um produto só (no lugar dos tipos).' } */
    /* #swagger.parameters['tipos'] = { in: 'query', type: 'string', description: 'Tipos de produto separados por vírgula (obrigatório sem produto).', example: '0,1' } */
    /* #swagger.parameters['unidade'] = { in: 'query', type: 'string', description: 'entrada (padrão) ou saida.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'todas, negativo (saldo < 0) ou positivo (saldo >= 0).' } */
    /* #swagger.parameters['sem_movimento'] = { in: 'query', type: 'string', description: 'S = inclui os produtos sem quantidade no inventário e sem nota no período.' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código, descrição, código de barras ou referência.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{&quot;campo&quot;:&quot;descricao|codigo|saldo&quot;,&quot;ordem&quot;:&quot;asc|desc&quot;}].' } */
    /* #swagger.parameters['com_notas'] = { in: 'query', type: 'string', description: '1 = acrescenta as notas de cada produto.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = só o total e o cabeçalho.' } */
    movimento.index(req, res);
});

module.exports = router;
