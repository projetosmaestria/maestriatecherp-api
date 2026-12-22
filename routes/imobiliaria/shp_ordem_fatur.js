var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ordem = require("../../controllers/imobiliaria/shp_ordem_fatur");

/* GET ordens de faturamento do Shopping */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as ordens de faturamento do Shopping (condomínio e publicidade) das empresas liberadas ao usuário. <code>situacao</code>: A (sem prévia), P (com prévia) ou F (faturada). <code>totais</code> soma todos os registros dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /shp_ordem_fatur?situacao=P&servico=C</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Descrição, transação, plano financeiro ou número da ordem.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A (sem prévia), P (com prévia) ou F (faturada). Vazio = todas.', example: 'P' } */
    /* #swagger.parameters['servico'] = { in: 'query', type: 'string', description: 'C (condomínio) ou P (publicidade).' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da ordem.', example: 1 } */
    /* #swagger.parameters['vencimento_inicio'] = { in: 'query', type: 'string', description: 'Vencimento a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['vencimento_fim'] = { in: 'query', type: 'string', description: 'Vencimento até (AAAA-MM-DD).' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estas ordens (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /shp_ordem_fatur/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e os totais.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'transacao,notas' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;vencimento&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    ordem.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado das ordens de faturamento do Shopping.` */
    ordem.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário e, da empresa pedida, as transações de venda de serviço com as séries e o plano financeiro sugerido, e os serviços do condomínio e da publicidade (Parâmetros do sistema).` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa. Sem ela, vale a do login.', example: 1 } */
    ordem.opcoes(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo da ordem para a prévia lateral: totais de locatários e proprietários, extras, pendências, e os números das notas (nulos sem a permissão 033.01) e dos títulos (nulos sem a 102.01).` */
    ordem.resumo(req, res);
});

router.get('/:id/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da ordem, uma linha por box e cobrado, em <code>locatarios</code> e <code>proprietarios</code>. As linhas com o mesmo <code>grupo</code> vão na mesma nota. <code>desatualizada</code> é S quando locação, extra ou box mudou depois da prévia; <code>pendencias</code> impedem o faturamento e <code>avisos</code> não. Na ordem faturada, cada linha traz a nota e o título.` */
    ordem.previa(req, res);
});

router.post('/:id/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera (ou refaz) a prévia: divide o valor da ordem pelos coeficientes dos boxes ativos e junta os extras do tipo e da empresa da ordem com vencimento até o dela. O crédito abate a cobrança do box. Responde 409 na ordem faturada. Exige a permissão 707.06.` */
    ordem.gerarPrevia(req, res);
});

router.get('/:id/relatorio', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do relatório da ordem (os mesmos da prévia). Exige a permissão 707.05.` */
    ordem.relatorio(req, res);
});

router.post('/:id/faturar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Fatura a ordem (definitivo): grava as notas de serviço e os títulos no contas a receber, tudo ou nada. Prévia desatualizada responde 409 com <code>desatualizada: true</code>; pendências respondem 422 com a lista em <code>erros</code>. Exige a permissão 707.07.` */
    ordem.faturar(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna a ordem: apaga as notas, os títulos e a prévia e devolve os extras para em aberto. Responde 409, com a lista em <code>erros</code>, se houver título recebido, agrupado, descontado, com boleto registrado ou em remessa, ou nota transmitida. Exige a permissão 707.08.` */
    ordem.estornar(req, res);
});

/* GET ordem */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna a ordem. Ordem de empresa não liberada ao usuário responde 404.` */
    ordem.read(req, res);
});

/* POST ordem */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui uma ordem de faturamento (422 com a lista dos problemas). <code>servico</code>: C (condomínio) ou P (publicidade). Se já houver ordem da mesma empresa, tipo e vencimento, responde 409 com <code>confirmar: true</code>; para seguir, envie <code>confirmar: 'S'</code>. Exige a permissão 707.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'CONDOMÍNIO 01/2027', filial: 1, servico: 'C', data_fatur: '2026-12-22', vencimento: '2027-01-10', valor: 50000, transacao: 19, serie: 32, plano_financeiro: 3, confirmar: '' } } */
    ordem.create(req, res);
});

/* PUT ordem */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a ordem ainda não faturada. A prévia é apagada (<code>previa_apagada: 'S'</code>) e precisa ser gerada de novo. Ordem faturada responde 409. Exige a permissão 707.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'CONDOMÍNIO 01/2027', filial: 1, servico: 'C', data_fatur: '2026-12-22', vencimento: '2027-01-10', valor: 52000, transacao: 19, serie: 32, plano_financeiro: 3, confirmar: '' } } */
    ordem.update(req, res);
});

/* DELETE ordem(ns) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias ordens não faturadas (números separados por vírgula), tudo ou nada: com alguma faturada, responde 409 com a lista em <code>bloqueados</code>. Os extras voltam a ficar em aberto. Exige a permissão 707.04.` */
    ordem.delete(req, res);
});

module.exports = router;
