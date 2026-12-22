var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var chamada = require("../../controllers/imobiliaria/shp_chamada_capital");

/* GET ordens de chamada de capital do Shopping */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as ordens de chamada de capital do Shopping das empresas liberadas ao usuário. <code>situacao</code>: A (sem prévia), P (com prévia) ou F (definitiva). <code>totais</code> soma todos os registros dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /shp_chamada_capital?situacao=P</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Descrição, observação, tipo de recebimento, plano financeiro ou número da ordem.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A (sem prévia), P (com prévia) ou F (definitiva). Vazio = todas.', example: 'P' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da ordem.', example: 1 } */
    /* #swagger.parameters['vencimento_inicio'] = { in: 'query', type: 'string', description: 'Vencimento a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['vencimento_fim'] = { in: 'query', type: 'string', description: 'Vencimento até (AAAA-MM-DD).' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estas ordens (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /shp_chamada_capital/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e os totais.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'boxes,titulos' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;vencimento&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    chamada.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado das ordens de chamada de capital do Shopping.` */
    chamada.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário, a soma dos coeficientes de chamada de capital dos boxes ativos (precisa ser 1), se o serviço está definido nos Parâmetros do sistema e, da empresa pedida, os tipos de recebimento e as sugestões de tipo e de plano financeiro.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa. Sem ela, vale a do login.', example: 1 } */
    chamada.opcoes(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo da ordem para a prévia lateral: totais, pendências e os números dos títulos (nulos sem a permissão 102.01).` */
    chamada.resumo(req, res);
});

router.get('/:id/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da ordem, um bloco por proprietário com os boxes dele. <code>desatualizada</code> é S quando box, proprietário ou cliente mudou depois da prévia; <code>pendencias</code> impedem o definitivo e <code>avisos</code> não. Na ordem definitiva, cada box traz o título.` */
    chamada.previa(req, res);
});

router.post('/:id/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera (ou refaz) a prévia: divide o valor da ordem pelos coeficientes de chamada de capital dos boxes ativos e pela quota de cada proprietário. Responde 422 quando os coeficientes não somam 1 e 409 na ordem definitiva. Exige a permissão 719.06.` */
    chamada.gerarPrevia(req, res);
});

router.get('/:id/relatorio', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do relatório da ordem (os mesmos da prévia). Exige a permissão 719.05.` */
    chamada.relatorio(req, res);
});

router.post('/:id/definitivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera os títulos no contas a receber (definitivo), tudo ou nada: um por proprietário que agrupa os imóveis ou um por box. Prévia desatualizada responde 409 com <code>desatualizada: true</code>; pendências respondem 422 com a lista em <code>erros</code>. Exige a permissão 719.07.` */
    chamada.definitivo(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna a ordem: apaga os títulos e a prévia. Responde 409, com a lista em <code>erros</code>, se houver título recebido, agrupado, descontado, com boleto registrado ou em remessa. Exige a permissão 719.08.` */
    chamada.estornar(req, res);
});

/* GET ordem */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna a ordem. Ordem de empresa não liberada ao usuário responde 404.` */
    chamada.read(req, res);
});

/* POST ordem */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui uma ordem de chamada de capital (422 com a lista dos problemas). Se já houver ordem da mesma empresa e vencimento, responde 409 com <code>confirmar: true</code>; para seguir, envie <code>confirmar: 'S'</code>. Exige a permissão 719.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Reforma da fachada', filial: 1, data_fatur: '2026-12-22', vencimento: '2027-01-20', valor: 80000, tipo_recebimento: 1, plano_financeiro: 3, centro_custo: 0, observacao: '', confirmar: '' } } */
    chamada.create(req, res);
});

/* PUT ordem */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a ordem ainda não definitiva. A prévia é apagada (<code>previa_apagada: 'S'</code>) e precisa ser gerada de novo. Ordem definitiva responde 409. Exige a permissão 719.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Reforma da fachada', filial: 1, data_fatur: '2026-12-22', vencimento: '2027-01-20', valor: 80000, tipo_recebimento: 1, plano_financeiro: 3, centro_custo: 0, observacao: '', confirmar: '' } } */
    chamada.update(req, res);
});

/* DELETE ordem(ns) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias ordens não definitivas (números separados por vírgula), tudo ou nada: com alguma definitiva, responde 409 com a lista em <code>bloqueados</code>. Exige a permissão 719.04.` */
    chamada.delete(req, res);
});

module.exports = router;
