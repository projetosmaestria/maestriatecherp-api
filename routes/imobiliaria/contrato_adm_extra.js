var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var extra = require("../../controllers/imobiliaria/contrato_adm_extra");

/* GET lançamentos extras do proprietário */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os lançamentos extras do proprietário (débitos e créditos repassados na ordem de repasse) dos contratos das empresas liberadas ao usuário, com os totais de débitos e de créditos do filtro.<br><br>
        <b>Exemplo</b>: <code>GET /contrato_adm_extra?situacao=A,P&inicio=2026-01-01&fim=2026-12-31</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Proprietário, serviço, imóvel, observação ou número do lançamento.', example: 'condomínio' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: A (em aberto), P (prévia), F (faturado), C (cancelado). Vazio = todas.', example: 'A,P' } */
    /* #swagger.parameters['deb_cre'] = { in: 'query', type: 'string', description: 'D (débito ao proprietário) ou C (crédito).', example: 'D' } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Data de referência a partir de (AAAA-MM-DD).', example: '2026-01-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Data de referência até (AAAA-MM-DD).', example: '2026-12-31' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa do contrato.', example: 1 } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Código do fornecedor proprietário.' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer', description: 'Código do imóvel (box).' } */
    /* #swagger.parameters['servico'] = { in: 'query', type: 'integer', description: 'Código do serviço.' } */
    /* #swagger.parameters['contrato'] = { in: 'query', type: 'integer', description: 'Número do contrato de administração.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes lançamentos (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contrato_adm_extra/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e os totais.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'observacao,data_cadastro' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;referencia&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    extra.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de lançamentos extras do proprietário.` */
    extra.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário (filtro da listagem).` */
    extra.opcoes(req, res);
});

router.get('/imoveis', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Imóveis ativos dos quais o proprietário é sócio, das empresas liberadas, com o contrato de administração ativo e se o proprietário está no repasse dele.` */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Código do fornecedor proprietário.', example: 10 } */
    /* #swagger.parameters['incluir'] = { in: 'query', type: 'integer', description: 'Imóvel atual do lançamento em edição (aparece mesmo inativo).' } */
    extra.imoveis(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do lançamento para a prévia da listagem: contrato, ordem de repasse e contas contábeis do serviço.` */
    extra.resumo(req, res);
});

router.post('/:id/replicar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Copia o lançamento para os meses seguintes até dezembro do mesmo ano (dia 1, em aberto), pulando os meses que já têm o mesmo lançamento. Exige a permissão 450.02.` */
    extra.replicar(req, res);
});

/* GET lançamento */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o lançamento extra. Lançamento de contrato de empresa não liberada ao usuário responde 404.` */
    extra.read(req, res);
});

/* POST lançamento */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra o lançamento (422 com a lista dos problemas): o imóvel precisa de contrato de administração ativo com o proprietário no repasse. Com <code>replicar: 'S'</code>, grava um por mês do mês informado até dezembro, pulando os meses que já têm. Lançamento igual no mesmo mês volta em <code>avisos</code>. Exige a permissão 450.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { proprietario: 10, imovel: 25, servico: 3, referencia: '2026-11-01', deb_cre: 'D', valor: 150.5, observacao: 'Condomínio Mês Novembro/2026', replicar: 'N' } } */
    extra.create(req, res);
});

/* PUT lançamento */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o lançamento (mesmo corpo do POST, sem replicar). Lançamento em prévia ou faturado na ordem de repasse não é alterado (422). Exige a permissão 450.03.` */
    extra.update(req, res);
});

/* DELETE lançamento(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários lançamentos (números separados por vírgula), tudo ou nada: se algum estiver em prévia ou faturado na ordem de repasse, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 450.04.` */
    extra.delete(req, res);
});

module.exports = router;
