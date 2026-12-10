var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var extra = require("../../controllers/imobiliaria/locacao_extra");

/* GET lançamentos extras da locação */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os lançamentos extras da locação (cobranças e descontos ao locatário cobrados junto com o aluguel) das locações das empresas liberadas ao usuário, com os totais de cobranças e de descontos do filtro.<br><br>
        <b>Exemplo</b>: <code>GET /locacao_extra?situacao=A,P,F&inicio=2026-01-01&fim=2026-12-31</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número da locação ou do lançamento, locatário, imóvel, serviço (descrição ou código) ou observação.', example: 'taxa de lixo' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: A (em aberto), P (prévia), F (faturado), C (cancelado). Vazio = todas.', example: 'A,P,F' } */
    /* #swagger.parameters['deb_cre'] = { in: 'query', type: 'string', description: 'C (cobrança: soma ao aluguel) ou D (desconto: abate do aluguel).', example: 'C' } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Vencimento a partir de (AAAA-MM-DD).', example: '2026-01-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Vencimento até (AAAA-MM-DD).', example: '2026-12-31' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da locação.', example: 1 } */
    /* #swagger.parameters['locacao'] = { in: 'query', type: 'integer', description: 'Número da locação.' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer', description: 'Código do cliente locatário.' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer', description: 'Código do imóvel.' } */
    /* #swagger.parameters['servico'] = { in: 'query', type: 'integer', description: 'Código do serviço.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes lançamentos (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /locacao_extra/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e os totais.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'observacao,data_cadastro' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;vencimento&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    extra.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de lançamentos extras da locação.` */
    extra.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário (filtro da listagem).` */
    extra.opcoes(req, res);
});

router.get('/locacao/:numero', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Locação para o formulário do lançamento: locatário, empresa, situação, vigência e os imóveis ativos dela. Locação de empresa não liberada responde 404.` */
    /* #swagger.parameters['incluir'] = { in: 'query', type: 'integer', description: 'Imóvel atual do lançamento em edição (aparece mesmo inativo).' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'Tipo do imóvel de &quot;incluir&quot;: B (box) ou S (sub-box).', example: 'B' } */
    extra.locacao(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do lançamento para a prévia da listagem: locação (vigência e situação) e ordem de aluguel.` */
    extra.resumo(req, res);
});

router.post('/:id/somar_base_ir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Passa o lançamento a somar na base de cálculo do Imposto de Renda do aluguel (não vale para faturado, cancelado nem quem já soma: 422). Exige a permissão 451.03.` */
    extra.somarBaseIr(req, res);
});

/* GET lançamento */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o lançamento extra. Lançamento de locação de empresa não liberada ao usuário responde 404.` */
    extra.read(req, res);
});

/* POST lançamento (parcelas) */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra as parcelas do lançamento numa transação (422 com a lista dos problemas): cada parcela com o valor cheio; a 1ª vence em <code>vencimento</code> e as seguintes no mês seguinte, no dia <code>dia_vencimento</code> (limitado ao último dia do mês). Observação vazia é montada como no desktop. Lançamento igual já gravado responde 409 com <code>duplicidade: true</code>; para gravar assim mesmo, envie <code>confirmar_duplicidade: 'S'</code>. Exige a permissão 451.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { locacao: 120, imovel: 25, tipo_imovel: 'B', servico: 3, vencimento: '2026-12-10', parcelas: 3, dia_vencimento: 10, deb_cre: 'C', valor: 150.5, repassar: 'N', soma_base_ir: 'N', observacao: '' } } */
    extra.create(req, res);
});

/* PUT lançamento */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o lançamento (mesmo corpo do POST, sem parcelas nem dia; não muda situação, parcela nem ordem de aluguel). Faturado ou cancelado não é alterado (422). Exige a permissão 451.03.` */
    extra.update(req, res);
});

/* DELETE lançamento(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários lançamentos (números separados por vírgula), tudo ou nada: se algum estiver em prévia ou faturado, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 451.04.` */
    extra.delete(req, res);
});

module.exports = router;
