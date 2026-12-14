var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var previsto = require("../../controllers/contabil/previsto_realizado");

/* GET opções (antes de /) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, a empresa e a competência iniciais (a seguinte à última encerrada no ano, ou o mês atual) e os níveis. Exige 169.02 (403).` */
    previsto.opcoes(req, res);
});

router.get('/cenarios', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Cenários que a empresa pode usar (os dela e os de todas as empresas), do mais recente ao mais antigo, e <code>padrao_por_ano</code> (o último cenário de cada ano, como o desktop escolhe). 422 sem empresa ou com empresa não liberada. Exige 169.02 (403).<br><br>
        <b>Exemplo</b>: <code>GET /contabil_previsto_realizado/cenarios?filial=1</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.', example: 1 } */
    previsto.cenarios(req, res);
});

router.get('/trimestral/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Opções da previsão e realização trimestral: empresas liberadas, a empresa inicial, o exercício e o mês inicial (o começo do trimestre da competência inicial) e as opções de contas. Exige 169.02 (403).` */
    previsto.trimestralOpcoes(req, res);
});

router.get('/trimestral', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Previsão e realização trimestral, só leitura (nada é gravado): até 3 meses do mesmo exercício a partir de <code>mes_inicial</code> (novembro mostra 2, dezembro 1) e o acumulado do ano (janeiro até o último mês mostrado). Cada conta de resultado com, em <code>meses</code>, previsto, realizado e diferença de cada mês e, em <code>ano</code>, o acumulado com % realizado. Mesmas regras de <code>GET /contabil_previsto_realizado</code> (valores pela natureza, diferença positiva = favorável, realizado sem apuração e encerramento, sintéticas somando as analíticas). <code>totais</code> com receitas, despesas e resultado por mês e no ano; <code>meses[].provisorio</code> quando a competência não está encerrada. Exige 169.02 (403); 422 com a lista dos problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_previsto_realizado/trimestral?filial=1&exercicio=2026&mes_inicial=4&cenario=4</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.', example: 1 } */
    /* #swagger.parameters['exercicio'] = { in: 'query', type: 'integer', description: 'Ano.', example: 2026 } */
    /* #swagger.parameters['mes_inicial'] = { in: 'query', type: 'integer', description: 'Primeiro mês (1 a 12).', example: 4 } */
    /* #swagger.parameters['cenario'] = { in: 'query', type: 'integer', description: 'Código do cenário (da empresa ou de todas as empresas).', example: 4 } */
    /* #swagger.parameters['contas'] = { in: 'query', type: 'string', description: 'todas | totalizadoras (sintéticas) | operacionais (analíticas).', example: 'todas' } */
    /* #swagger.parameters['zeradas'] = { in: 'query', type: 'string', description: 'S mostra as contas sem previsto e sem realizado.', example: 'N' } */
    /* #swagger.parameters['todos'] = { in: 'query', type: 'string', description: 'S: o previsto das sintéticas soma todos os itens da previsão.', example: 'N' } */
    previsto.trimestral(req, res);
});

/* GET relatório */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Previsão e realização de receitas e despesas na competência, só leitura (nada é gravado). Uma linha por conta de resultado do plano contábil (menos as que o plano financeiro marca para não totalizar no resultado) com previsto no cenário, realizado no mês (movimento contábil sem apuração e encerramento), diferença (despesa: previsto − realizado; receita: realizado − previsto; positivo = favorável) e % realizado. Valores pela natureza da conta (positivo do lado natural). Sintéticas somam as analíticas abaixo delas (o previsto pelo plano financeiro, só as que totalizam no resultado, a não ser com <code>todos=S</code>). Previsão e conta contábil ligadas pelo código reduzido. <code>totais</code> com receitas, despesas e o resultado (diferença com sinal: realizado − previsto). Com <code>coluna=S</code>, a coluna com a previsão de outro mês/cenário e o quadro <code>rateio</code>. Competência não encerrada: <code>provisorio: true</code>. Exige 169.02 (403); 422 com a lista dos problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_previsto_realizado?filial=1&exercicio=2026&mes=3&cenario=4&coluna=S&coluna_mes=2026-05&coluna_cenario=4</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.', example: 1 } */
    /* #swagger.parameters['exercicio'] = { in: 'query', type: 'integer', description: 'Ano da competência.', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', description: 'Mês da competência (1 a 12).', example: 3 } */
    /* #swagger.parameters['cenario'] = { in: 'query', type: 'integer', description: 'Código do cenário (da empresa ou de todas as empresas).', example: 4 } */
    /* #swagger.parameters['nivel'] = { in: 'query', type: 'string', description: 'analitico | sintetico.', example: 'analitico' } */
    /* #swagger.parameters['zeradas'] = { in: 'query', type: 'string', description: 'S mostra as contas sem previsto e sem realizado.', example: 'N' } */
    /* #swagger.parameters['todos'] = { in: 'query', type: 'string', description: 'S: o previsto das sintéticas soma todos os itens da previsão (também os que não totalizam no resultado).', example: 'N' } */
    /* #swagger.parameters['coluna'] = { in: 'query', type: 'string', description: 'S acrescenta a coluna de outro mês/cenário e o quadro do rateio.', example: 'N' } */
    /* #swagger.parameters['coluna_mes'] = { in: 'query', type: 'string', description: 'Mês/ano da coluna (aaaa-mm).', example: '2026-05' } */
    /* #swagger.parameters['coluna_cenario'] = { in: 'query', type: 'integer', description: 'Cenário da coluna.', example: 4 } */
    previsto.index(req, res);
});

module.exports = router;
