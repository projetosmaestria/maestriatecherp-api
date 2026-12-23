var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var estoque = require("../../controllers/contabil/estoque_sped");

/* Contábil e Escrita > SPED > Estoque do bloco K (as rotas fixas ficam antes de /:id) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Lista as apurações do estoque do bloco K (uma por empresa e mês) das empresas liberadas, com a quantidade de saldos que vão no arquivo, de saldos negativos e de diferenças em meses já transmitidos. Situações: ABERTA e FECHADA (só a fechada entra no SPED Fiscal). Exige 1067.01 (403).<br><br><b>Exemplo</b>: <code>GET /contabil_estoque_sped?filial=1&situacao=ABERTA</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código ou descrição de um produto com saldo no mês.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas ao usuário).' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'ABERTA ou FECHADA.' } */
    /* #swagger.parameters['mes_inicial'] = { in: 'query', type: 'string', description: 'A partir do mês (AAAA-MM).' } */
    /* #swagger.parameters['mes_final'] = { in: 'query', type: 'string', description: 'Até o mês (AAAA-MM).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_estoque_sped/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/contabil_estoque_sped).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total.' } */
    estoque.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado do estoque do bloco K. Exige 1067.01.` */
    estoque.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Empresas liberadas ao usuário, com o leiaute do bloco K dos parâmetros, o sugerido pelo CNAE e os inventários encerrados em fim de mês. Exige 1067.01.` */
    estoque.opcoes(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Apuração com o resumo por tipo de estoque e por tipo do item, os pontos a conferir e se o arquivo dela já foi transmitido. Exige 1067.01; 404 se não existe ou é de empresa não liberada.` */
    estoque.read(req, res);
});

router.get('/:id/saldos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Saldo de cada produto no fim do mês (registro K200), na unidade base, próprio, com terceiros ou de terceiros. Saldo negativo não vai no arquivo. Exige 1067.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código ou descrição do produto.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'ARQUIVO (vão no arquivo) ou NEGATIVO (vazio = todos).' } */
    /* #swagger.parameters['tipo_estoque'] = { in: 'query', type: 'string', description: 'PROPRIO, PROPRIO_COM_TERCEIROS ou DE_TERCEIROS.' } */
    /* #swagger.parameters['tipo_item'] = { in: 'query', type: 'string', description: 'Tipo do item no SPED (00 a 06 ou 10).' } */
    estoque.saldos(req, res);
});

router.get('/:id/correcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Diferenças entre o saldo já transmitido de meses anteriores e o calculado agora na mesma data (registro K280). Só vão no arquivo as marcadas com <code>incluir</code> S. Exige 1067.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código ou descrição do produto.' } */
    /* #swagger.parameters['incluir'] = { in: 'query', type: 'string', description: 'S (vão no arquivo) ou N (vazio = todas).' } */
    estoque.correcoes(req, res);
});

router.post('/apurar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Apura (ou refaz) o estoque de um mês já terminado: MOVIMENTOS usa o estoque da empresa no último dia do mês; INVENTARIO, o inventário encerrado com essa data final. Exige 1067.02; 409 com o mês fechado; 422 em empresa do Simples Nacional ou sem o inventário.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2026, mes: 11, origem: 'MOVIMENTOS' } } */
    estoque.apurar(req, res);
});

router.put('/:id/correcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Escolhe as correções de meses já transmitidos que vão no arquivo: os códigos em <code>correcoes</code> ou <code>todas: true</code>. Exige 1067.02; 409 com o mês fechado.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { incluir: 'S', correcoes: [1, 2] } } */
    estoque.incluir(req, res);
});

router.post('/:id/fechar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Fecha o mês: o SPED Fiscal só usa o estoque fechado. Exige 1067.03.` */
    estoque.fechar(req, res);
});

router.post('/:id/reabrir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Reabre o mês. Exige 1067.03; 409 se o SPED Fiscal com este estoque já foi transmitido.` */
    estoque.reabrir(req, res);
});

module.exports = router;
