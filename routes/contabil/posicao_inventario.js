var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var posicao = require("../../controllers/contabil/posicao_inventario");

/* GET opções do relatório (antes de /) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário (com as casas decimais da quantidade), os tipos de produto (0 a 11), as unidades (padrão de entrada, padrão de saída, todas) e as situações do estoque. Exige 096.05 (403).` */
    posicao.opcoes(req, res);
});

/* GET posição do estoque inventariado */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Saldo de cada produto na data, a partir do último inventário encerrado da empresa com data final anterior à data (sem ele, todos os movimentos até a data): quantidade no inventário + entradas − saídas das notas do período (itens não cancelados, série que gera estoque, CFOP marcado para o inventário), na unidade escolhida. Devolve <code>total</code>, <code>negativos</code>, o inventário base, o período e as linhas (produto, nº do fabricante, referência, descrição, unidade, quantidade no inventário, movimento e saldo). Exige 096.05 (403); 422 com os problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_posicao_inventario?filial=1&data=2026-11-30&tipos=1,7,8&unidade=entrada&situacao=negativo</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (liberada ao usuário).', example: 1 } */
    /* #swagger.parameters['data'] = { in: 'query', type: 'string', description: 'Movimentos até (AAAA-MM-DD), no máximo hoje.', example: '2026-11-30' } */
    /* #swagger.parameters['produto'] = { in: 'query', type: 'integer', description: 'Só este produto (os tipos são ignorados).' } */
    /* #swagger.parameters['tipos'] = { in: 'query', type: 'string', description: 'Tipos de produto (0 a 11, separados por vírgula).', example: '1,7,8' } */
    /* #swagger.parameters['unidade'] = { in: 'query', type: 'string', description: 'entrada | saida | todas.', example: 'entrada' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'todas | negativo (< 0) | positivo (>= 0).', example: 'todas' } */
    /* #swagger.parameters['zerados'] = { in: 'query', type: 'string', description: 'S = inclui os produtos com saldo zero.', example: 'N' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código do produto ou palavras da descrição, do nº do fabricante ou da referência.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'descricao | codigo | saldo (ou JSON [{campo, ordem}]).', example: 'descricao' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Linhas por página (até 1000); 0 = todas (exportação).', example: 100 } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o cabeçalho com o total.' } */
    posicao.index(req, res);
});

module.exports = router;
