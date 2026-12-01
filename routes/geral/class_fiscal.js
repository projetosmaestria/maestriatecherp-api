var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var class_fiscal = require("../../controllers/geral/class_fiscal");

/* Cadastros > Classificações fiscais (NCM). Permissões 087 - Classificações fiscais. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as classificações fiscais com a quantidade de produtos de cada uma. Filtros: <code>texto</code> (NCM com ou sem pontos, descrição ou código), <code>uso</code> (S = usadas por produtos, N = sem uso), <code>avancado</code> (filtro avançado em JSON), <code>colunas</code> (colunas escolhidas na grid), <code>somente_total=1</code>, <code>ordem</code> (JSON [{campo, ordem}]: codigo, ncm, ex, descricao, data_inicio, produtos), <code>offset</code>, <code>limit</code> (até 100; -1 = todos). Usada também pela busca dos cadastros de produto e grade.` */
    class_fiscal.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Catálogo do filtro avançado da listagem (campos, operadores e filtros prontos).` */
    class_fiscal.filtros(req, res);
});

router.get('/:id/regras', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Regras fiscais (ICMS, IPI/II, CFOP, Cofins, FCP, IBS/CBS, comissão...) que usam a classificação, paginadas (<code>offset</code>, <code>limit</code>), com o <code>resumo</code> por tipo.` */
    class_fiscal.regras(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Classificação fiscal com os produtos que a usam (quantidade e os 10 mais recentes) e onde mais é usada.` */
    class_fiscal.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra: <code>ncm</code> (8 dígitos), <code>ex</code>, <code>descricao</code>, <code>data_inicio</code>, <code>data_fim</code>, <code>numero_ato</code>, <code>ano_ato</code>, <code>codigo_efd</code>, <code>gerar_efd</code> (S/N). NCM + EX único. Exige 087.02. 422 com a lista de problemas.` */
    class_fiscal.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera (mesmo corpo do cadastro). Exige 087.03.` */
    class_fiscal.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias (códigos separados por vírgula). Tudo ou nada: se alguma for usada por produto, grade ou regra fiscal, nenhuma é excluída (409 com <code>bloqueados</code>). Exige 087.04.` */
    class_fiscal.delete(req, res);
});

module.exports = router;
