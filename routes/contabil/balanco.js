var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var balanco = require("../../controllers/contabil/balanco");

/* GET opções do balanço (antes de /) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, a empresa e a competência iniciais e os níveis de detalhe do plano contábil (<code>niveis</code>; 0 = todas as contas). Exige 167.04 (403).` */
    balanco.opcoes(req, res);
});

/* GET balanço patrimonial */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Balanço patrimonial de uma empresa no fim do mês escolhido, ao lado do fim do exercício anterior (31/12), só leitura. As seções (<code>secoes</code>: ativo, passivo e patrimônio líquido) seguem o plano contábil e o tipo de cada conta; as sintéticas somam só as analíticas da própria seção. O resultado que ainda não foi transferido no encerramento aparece no patrimônio líquido (<code>resultado</code>), e a coluna de competência não encerrada vem com <code>provisorio</code>. Devolve ainda os totais com a diferença entre ativo e passivo + patrimônio líquido, os lançamentos em contas fora do balanço (<code>fora</code>) e a conferência do plano, com as contas que parecem mal classificadas (<code>conferencia</code>). Exige 167.04 (403); 422 com a lista dos problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_balanco?filial=1&exercicio=2026&mes=12&nivel=3</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (obrigatória, liberada ao usuário).', example: 1 } */
    /* #swagger.parameters['exercicio'] = { in: 'query', type: 'integer', description: 'Ano.', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', description: 'Mês (1 a 12): a posição é a do último dia dele.', example: 12 } */
    /* #swagger.parameters['nivel'] = { in: 'query', type: 'integer', description: 'Nível de detalhe do plano (1 = só os grupos principais; 0 = todas as contas).', example: 3 } */
    /* #swagger.parameters['zeradas'] = { in: 'query', type: 'string', description: 'S = inclui as contas ativas sem saldo nas duas datas.', example: 'N' } */
    balanco.index(req, res);
});

module.exports = router;
