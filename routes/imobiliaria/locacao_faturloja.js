var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var faturamento = require("../../controllers/imobiliaria/locacao_faturloja");

/* GET faturamento de loja */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os lançamentos do faturamento de loja (o faturamento informado pelo locatário e o excedente sobre o mínimo, cobrado com o aluguel) das locações das empresas liberadas ao usuário, com os totais do faturamento informado e do valor calculado do filtro.<br><br>
        <b>Exemplo</b>: <code>GET /locacao_faturloja?situacao=A,P,F&inicio=2026-01-01&fim=2026-12-31</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número da locação, do locatário ou do lançamento, nome do locatário ou imóvel.', example: 'loja 12' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: A (em aberto), P (prévia), F (faturado), C (cancelado). Vazio = todas.', example: 'A,P,F' } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Data de referência a partir de (AAAA-MM-DD).', example: '2026-01-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Data de referência até (AAAA-MM-DD).', example: '2026-12-31' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da locação.', example: 1 } */
    /* #swagger.parameters['locacao'] = { in: 'query', type: 'integer', description: 'Número da locação.' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer', description: 'Código do cliente locatário.' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer', description: 'Código do imóvel.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes lançamentos (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /locacao_faturloja/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e os totais.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'valor_minimo_fatur,data_cadastro' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data_refer&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    faturamento.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem do faturamento de loja.` */
    faturamento.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário (filtro da listagem).` */
    faturamento.opcoes(req, res);
});

router.get('/locacao/:numero', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Locação para o formulário do faturamento: locatário, empresa, situação, vigência, faturamento mínimo, % sobre o faturamento, faturamento da loja no 13º (S simples, D dobrado) e os imóveis dela. Locação de empresa não liberada responde 404.` */
    faturamento.locacao(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do lançamento para a prévia da listagem: locação (vigência, situação, mínimo e percentual) e ordem de aluguel.` */
    faturamento.resumo(req, res);
});

router.post('/:id/somar_base_ir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Passa o lançamento a somar na base de cálculo do Imposto de Renda do aluguel (não vale para faturado, cancelado, sem valor calculado nem quem já soma: 422). Exige a permissão 452.03.` */
    faturamento.somarBaseIr(req, res);
});

/* GET lançamento */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o lançamento do faturamento de loja. Lançamento de locação de empresa não liberada ao usuário responde 404.` */
    faturamento.read(req, res);
});

/* POST faturamento (um lançamento por imóvel) */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lança o faturamento de uma locação: um lançamento por imóvel informado, todos com a mesma data de referência, numa transação (422 com a lista dos problemas). O valor calculado (excedente sobre o mínimo) é feito aqui, com o mínimo e o percentual da locação; <code>calcular_dobrado</code> só vale em janeiro. Faturamento igual já gravado (mesma locação, imóvel, data e valor) responde 409 com <code>duplicidade: true</code>; para gravar assim mesmo, envie <code>confirmar_duplicidade: 'S'</code>. Exige a permissão 452.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { locacao: 120, data_refer: '2026-11-05', calcular_dobrado: 'N', itens: [{ imovel: 25, tipo_imovel: 'B', valor_fatur: 85000, repassar: 'N' }] } } */
    faturamento.create(req, res);
});

/* PUT lançamento */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera um lançamento em aberto e refaz o cálculo com o mínimo e o percentual atuais da locação (não muda situação nem ordem de aluguel). Em prévia, faturado ou cancelado não é alterado (422). Exige a permissão 452.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { locacao: 120, imovel: 25, tipo_imovel: 'B', data_refer: '2026-11-05', valor_fatur: 85000, calcular_dobrado: 'N', repassar: 'N', soma_base_ir: 'N' } } */
    faturamento.update(req, res);
});

/* DELETE lançamento(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários lançamentos (números separados por vírgula), tudo ou nada: se algum estiver em prévia ou faturado, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 452.04.` */
    faturamento.delete(req, res);
});

module.exports = router;
