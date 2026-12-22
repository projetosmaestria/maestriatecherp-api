var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var locacao = require("../../controllers/imobiliaria/shp_locacao");

/* GET locações do Shopping */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as locações dos boxes do Shopping das empresas liberadas ao usuário. Um box pode ter uma locação ativa em cada empresa (ex.: condomínio e publicidade).<br><br>
        <b>Exemplo</b>: <code>GET /shp_locacao?ativo=S&filial=1&texto=box a-01</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número da locação, locatário (nome, fantasia, código ou CPF/CNPJ), box ou observação.' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S (ativas) ou N (inativas). Vazio = todas.', example: 'S' } */
    /* #swagger.parameters['vencida'] = { in: 'query', type: 'string', description: 'S para só as ativas com o término vencido.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da locação.', example: 1 } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer', description: 'Código do cliente locatário.' } */
    /* #swagger.parameters['box'] = { in: 'query', type: 'integer', description: 'Código do box.' } */
    /* #swagger.parameters['cadastro_inicio'] = { in: 'query', type: 'string', description: 'Cadastradas a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['cadastro_fim'] = { in: 'query', type: 'string', description: 'Cadastradas até (AAAA-MM-DD).' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estas locações (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /shp_locacao/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'proprietario,data_cadastro' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;codigo&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todas.', example: 100 } */
    locacao.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado das locações do Shopping.` */
    locacao.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário e, em <code>padrao</code>, a empresa do login (já escolhida na locação nova).` */
    locacao.opcoes(req, res);
});

router.get('/relatorio', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Linhas do relatório de locações, uma por box, com o proprietário principal atual. Aceita os mesmos filtros da listagem. Exige a permissão 706.05.` */
    /* #swagger.parameters['modelo'] = { in: 'query', type: 'string', description: 'Ordem das linhas: box, locatario ou proprietario.', example: 'box' } */
    locacao.relatorio(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo da locação para a prévia: boxes, contato do locatário, avisos e os títulos em aberto (nulo sem a permissão 102.01).` */
    locacao.resumo(req, res);
});

router.put('/:id/situacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Ativa ou inativa a locação. Ativar exige os boxes ativos e sem outra locação ativa na empresa (422). Inativar com título em aberto do locatário responde 409 com <code>confirmar: true</code>; para seguir, envie <code>confirmar: 'S'</code>. Exige a permissão 706.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { ativo: 'N', confirmar: 'S' } } */
    locacao.situacao(req, res);
});

/* GET locação */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna a locação com os boxes. Locação de empresa não liberada ao usuário responde 404.` */
    locacao.read(req, res);
});

/* POST locação */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma locação, já ativa (422 com a lista dos problemas). Obrigatórios: empresa, locatário ativo, início e ao menos um box ativo que não esteja em outra locação ativa da mesma empresa. O término é opcional. Exige a permissão 706.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, locatario: 120, inicio: '2027-01-01', termino: '2028-12-31', agrupar_boleto: 'S', observacao: '', boxes: [25, 26] } } */
    locacao.create(req, res);
});

/* PUT locação */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a locação (mesmo corpo do POST; a situação muda em /situacao). A empresa não pode ser trocada depois que a locação entrou numa ordem de faturamento (422). Exige a permissão 706.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, locatario: 120, inicio: '2027-01-01', termino: '', agrupar_boleto: 'S', observacao: '', boxes: [25] } } */
    locacao.update(req, res);
});

/* DELETE locação(ões) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias locações (números separados por vírgula), tudo ou nada: se alguma tiver ordem, prévia, extra ou título, responde 409 com a lista em <code>bloqueados</code>. Exige a permissão 706.04.` */
    locacao.delete(req, res);
});

module.exports = router;
