var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var taxa = require("../../controllers/contabil/taxa_inadimplencia");

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário (com as contas do faturamento de cada uma), as empresas que a tela escolhe no início (as que têm contas configuradas), o período padrão (os últimos 12 meses até o atual) e se o parâmetro já existe na base. Exige 169.02 (403).` */
    taxa.opcoes(req, res);
});

router.get('/titulos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Títulos a receber que formam o vencido de um mês: <code>tipo=12m</code> (competência nos 12 meses que terminam no mês) ou <code>tipo=total</code>. Vencido = vencimento até o fim do mês e antes de hoje, sem pagamento até o fim do mês (pago depois aparece com a data); sem os agrupados. Até 2.000, do vencimento mais antigo; <code>ocultos</code> conta os que as permissões de Recebimentos não deixam ver. Exige 169.02 e 102.01 (403); 422 com os problemas dos filtros.<br><br><b>Exemplo</b>: <code>GET /contabil_taxa_inadimplencia/titulos?filiais=1,2&periodo=2026-11&tipo=12m</code>` */
    /* #swagger.parameters['filiais'] = { in: 'query', type: 'string', description: 'Empresas separadas por vírgula (só as liberadas).', example: '1,2' } */
    /* #swagger.parameters['periodo'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM).', example: '2026-11' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: '12m ou total.', example: '12m' } */
    taxa.titulos(req, res);
});

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Taxa de inadimplência mês a mês, só leitura. Para cada mês: faturamento de cada empresa (lançamentos a débito nas contas do faturamento do parâmetro da empresa, pela competência do lote, sem apuração e encerramento), faturamento dos 12 meses que terminam no mês, vencido nos 12 meses (títulos com competência na janela vencidos e sem pagamento no fim do mês), taxa (vencido 12 meses ÷ faturamento 12 meses × 100), vencido total no fim do mês e índice (vencido total ÷ faturamento médio mensal × 100). Mês não encerrado em alguma empresa vem com <code>provisorio: true</code>. Até 36 meses, mês final até o atual. Exige 169.02 (403); 422 com a lista dos problemas dos filtros.<br><br><b>Exemplo</b>: <code>GET /contabil_taxa_inadimplencia?filiais=1,2&inicio=2025-12&fim=2026-11</code>` */
    /* #swagger.parameters['filiais'] = { in: 'query', type: 'string', description: 'Empresas separadas por vírgula (só as liberadas).', example: '1,2' } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Mês inicial (AAAA-MM; padrão: 11 meses antes do final).', example: '2025-12' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Mês final (AAAA-MM; padrão: o atual).', example: '2026-11' } */
    taxa.index(req, res);
});

module.exports = router;
