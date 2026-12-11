var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var reajuste = require("../../controllers/imobiliaria/reajuste_aluguel");

/* GET reajustes de aluguel */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os reajustes anuais de aluguel das empresas liberadas ao usuário, com a quantidade de locações e imóveis da lista e os totais atual e reajustado.<br><br>
        <b>Exemplo</b>: <code>GET /reajuste_aluguel?situacao=A,P&ano=2026</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número do reajuste ou da locação, mês/ano (11/2026), observação, empresa, índice, locatário ou imóvel da lista.', example: '11/2026' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: A (em aberto), P (prévia), F (definitivo), C (cancelado). Vazio = todas.', example: 'A,P' } */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', example: 11 } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa do reajuste.', example: 1 } */
    /* #swagger.parameters['indice'] = { in: 'query', type: 'integer', description: 'Índice financeiro.' } */
    /* #swagger.parameters['locacao'] = { in: 'query', type: 'integer', description: 'Só os reajustes com esta locação na lista.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes reajustes (códigos separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /reajuste_aluguel/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'variacao,data_cadastro' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;referencia&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    reajuste.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de reajustes de aluguel.` */
    reajuste.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário e índices financeiros (filtros e formulário).` */
    reajuste.opcoes(req, res);
});

router.get('/periodos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Períodos padrão do mês/ano do reajuste: aplicado (do dia 1º do mês até o fim do 12º mês) e da variação (os 12 meses anteriores).` */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', example: 11 } */
    reajuste.periodos(req, res);
});

router.get('/variacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Variação acumulada (composta) dos percentuais mensais do índice financeiro no período, com os meses usados e os que faltam no cadastro do índice.` */
    /* #swagger.parameters['indice'] = { in: 'query', type: 'integer', example: 1 } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', example: '2025-11-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', example: '2026-10-31' } */
    reajuste.variacao(req, res);
});

router.post('/calcular', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Calcula a lista do reajuste com os dados da tela, sem gravar: locações ativas da empresa, com o índice e o aniversário no mês do reajuste (ou só as do filtro), um item por imóvel com o valor atual e o reajustado, e as locações que ficaram de fora com o motivo. Na alteração, envie <code>reajuste</code> (o código) para as linhas dele não contarem como "em outro reajuste".` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, indice: 2, ano: 2026, mes: 11, valor_indice: 4.5, locacoes: [], reajuste: '' } } */
    reajuste.calcular(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do reajuste para a prévia da listagem: totais da lista, das parcelas da prévia e do faturamento mínimo e as locações de maior valor.` */
    reajuste.resumo(req, res);
});

router.get('/:id/parcelas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Parcelas (e 13º) calculadas pela prévia: valor atual, reajustado, desconto e líquido.` */
    reajuste.parcelas(req, res);
});

router.post('/:id/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera a prévia: recalcula a lista com os valores atuais dos imóveis e grava as parcelas e o faturamento mínimo que seriam alterados, sem mexer nos contratos. O reajuste fica em prévia. Definitivo ou cancelado responde 422. Exige a permissão 454.06.` */
    reajuste.previa(req, res);
});

router.post('/:id/definitivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Aplica o reajuste numa transação: parcelas e 13º do período aplicado (fora faturados e cancelados, com o desconto da locação), valor sugerido do box/sub-box, valor do imóvel na locação e faturamento mínimo. Exige a permissão 454.07.` */
    reajuste.definitivo(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna um reajuste definitivo: os valores voltam aos anteriores e o reajuste fica em aberto. Com ordem de aluguel faturada depois dele com imóveis do reajuste, responde 409 com as ordens em <code>bloqueados</code>. Exige a permissão 454.08.` */
    reajuste.estornar(req, res);
});

router.delete('/:id/locacao/:locacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Tira a locação (todos os imóveis dela) da lista de um reajuste não definitivo; a remoção fica no histórico de observações do contrato. Exige a permissão 454.04.` */
    reajuste.removerLocacao(req, res);
});

/* GET reajuste */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o reajuste com o filtro de locações, a lista (um item por imóvel) e o faturamento mínimo. Reajuste de empresa não liberada ao usuário responde 404.` */
    reajuste.read(req, res);
});

/* POST reajuste */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui o reajuste em aberto, com o filtro de locações e a lista calculada no servidor (422 com a lista dos problemas). Em <code>itens</code>, os imóveis que ficam na lista (sem ele, a lista calculada inteira). Exige a permissão 454.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, indice: 2, ano: 2026, mes: 11, valor_indice: 4.5, observacao: '', data_variacao_inicial: '2025-11-01', data_variacao_final: '2026-10-31', locacoes: [], itens: [{ locacao: 120, imovel: 25, tipo_imovel: 'B' }] } } */
    reajuste.create(req, res);
});

/* PUT reajuste */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera um reajuste em aberto ou em prévia (a prévia é desfeita e o reajuste volta a em aberto); a lista é refeita no servidor. Definitivo ou cancelado responde 422. Exige a permissão 454.03.` */
    reajuste.update(req, res);
});

/* DELETE reajuste(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários reajustes (códigos separados por vírgula), tudo ou nada: se algum for definitivo, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Leva a lista, a prévia, o faturamento mínimo e o filtro. Exige a permissão 454.04.` */
    reajuste.delete(req, res);
});

module.exports = router;
