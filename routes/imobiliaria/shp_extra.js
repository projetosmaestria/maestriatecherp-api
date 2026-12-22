var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var extra = require("../../controllers/imobiliaria/shp_extra");
var ordem = require("../../controllers/imobiliaria/shp_ordem_fatur");

/* GET extras do Shopping */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os extras dos boxes do Shopping (cobranças e créditos avulsos) das empresas liberadas ao usuário. <code>totais</code> traz débitos, créditos e o saldo de todos os registros dos filtros. O locatário é o da locação ativa do box na empresa do extra.<br><br>
        <b>Exemplo</b>: <code>GET /shp_extra?situacao=A&tipo=C&vencimento_inicio=2027-01-01&vencimento_fim=2027-01-31</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Box, serviço, locatário atual, observação, número do extra ou da nota.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A (em aberto), O (em ordem de faturamento) ou F (faturado). Vazio = todos.', example: 'A' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'C (condomínio), P (publicidade) ou M (individual).' } */
    /* #swagger.parameters['deb_cre'] = { in: 'query', type: 'string', description: 'D (débito) ou C (crédito, que abate).' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa do extra.', example: 1 } */
    /* #swagger.parameters['box'] = { in: 'query', type: 'integer', description: 'Código do box.' } */
    /* #swagger.parameters['servico'] = { in: 'query', type: 'integer', description: 'Código do serviço.' } */
    /* #swagger.parameters['lote'] = { in: 'query', type: 'integer', description: 'Número do lote.' } */
    /* #swagger.parameters['vencimento_inicio'] = { in: 'query', type: 'string', description: 'Vencimento a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['vencimento_fim'] = { in: 'query', type: 'string', description: 'Vencimento até (AAAA-MM-DD). Extra sem vencimento não entra.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes extras (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /shp_extra/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e os totais.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'proprietario,data_cadastro' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;vencimento&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    extra.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado dos extras do Shopping.` */
    extra.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário, cada uma com o tipo de cobrança sugerido (<code>tipo_sugerido</code>), e em <code>padrao</code> a empresa do login.` */
    extra.opcoes(req, res);
});

router.get('/relatorio', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Linhas do relatório de extras, com o locatário e o proprietário atuais e os totais de débitos, créditos e saldo. Aceita os mesmos filtros da listagem. Exige a permissão 179.04.` */
    /* #swagger.parameters['modelo'] = { in: 'query', type: 'string', description: 'Ordem das linhas: box, servico, locatario ou proprietario.', example: 'box' } */
    extra.relatorio(req, res);
});

/* Extra individual: faturar os escolhidos de um box e estornar a nota */
router.get('/faturar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Extras individuais (tipo M) em aberto de um box, por empresa, com de quem cobrar (<code>cobrado</code>, ou o motivo em <code>problema</code>) e as transações, séries e planos para a nota. Informe <code>box</code> ou <code>extra</code>.` */
    /* #swagger.parameters['box'] = { in: 'query', type: 'integer', description: 'Código do box.', example: 25 } */
    /* #swagger.parameters['extra'] = { in: 'query', type: 'integer', description: 'Número do extra: usa o box dele.' } */
    ordem.opcoesExtra(req, res);
});

router.post('/faturar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Fatura os extras individuais escolhidos, do mesmo box e da mesma empresa, numa nota de serviço só, com a data de hoje. A cobrança é do locatário da locação ativa ou, sem locação, do proprietário principal. Exige a permissão 707.07.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { extras: [120, 121], transacao: 19, serie: 32, plano_financeiro: 3, vencimento: '2027-01-10' } } */
    ordem.faturarExtras(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna a nota do extra individual: apaga a nota e o título e reabre todos os extras dela. Responde 409, com a lista em <code>erros</code>, se o título foi recebido, agrupado, descontado, tem boleto registrado ou está em remessa, ou se a nota foi transmitida. Exige a permissão 707.08.` */
    ordem.estornarExtra(req, res);
});

router.get('/lote/:lote', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Extras de um lote, com os totais, os boxes e quantos já estão em ordem ou faturados (<code>fechados</code>). <code>fora</code> é a quantidade de extras do lote em empresas não liberadas ao usuário.` */
    extra.lote(req, res);
});

router.delete('/lote/:lote', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui o lote inteiro, tudo ou nada: com algum extra em ordem ou faturado, responde 409 com a lista em <code>bloqueados</code>. Exige a permissão 179.05.` */
    extra.deleteLote(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do extra para a prévia: contato do locatário atual, números do lote e os dados da nota (nulos sem a permissão 033.01).` */
    extra.resumo(req, res);
});

/* GET extra */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o extra. Extra de empresa não liberada ao usuário responde 404.` */
    extra.read(req, res);
});

/* POST extra */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lança um extra em um ou vários boxes, com uma ou mais parcelas (422 com a lista dos problemas). É gravado um registro por box e parcela, com o valor cheio em cada parcela, todos no mesmo lote. <code>tipo</code>: C (condomínio), P (publicidade) ou M (individual). <code>deb_cre</code>: D (débito) ou C (crédito). <code>dia_vencimento</code> vale da 2ª parcela em diante; nos meses mais curtos, vence no último dia. Se já houver lançamento igual em aberto, responde 409 com <code>confirmar: true</code>; para seguir, envie <code>confirmar: 'S'</code>. Exige a permissão 179.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, servico: 30, tipo: 'C', deb_cre: 'D', itens: [{ box: 25, valor: 86.4 }, { box: 26, valor: 91.2 }], parcelas: 3, vencimento: '2027-01-31', dia_vencimento: 31, observacao: '', confirmar: '' } } */
    extra.create(req, res);
});

/* PUT extra */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera um extra em aberto. Em ordem de faturamento ou faturado responde 409. O número, a parcela, o lote e a data de cadastro não mudam. Exige a permissão 179.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, box: 25, servico: 30, tipo: 'C', deb_cre: 'D', valor: 86.4, vencimento: '2027-01-31', observacao: '' } } */
    extra.update(req, res);
});

/* DELETE extra(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários extras (números separados por vírgula), tudo ou nada: se algum estiver em ordem ou faturado, responde 409 com a lista em <code>bloqueados</code>. Exige a permissão 179.05.` */
    extra.delete(req, res);
});

module.exports = router;
