var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var filtros = require("../../controllers/geral/filtro_salvo");

/* Filtros avançados salvos das listagens do SAX Web (tabela filtro_salvo) */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Filtros salvos da <code>tela</code> (ex.: produtos): os do usuário e os compartilhados por outros, com <code>definicao</code> (condições e grupos), <code>meu</code> e <code>pode_alterar</code> (dono ou supervisor).` */
    filtros.index(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Salva um filtro: <code>{ tela, nome, definicao, compartilhado: 'S'|'N' }</code>. A definição é validada pelo catálogo de campos da tela (422 com os problemas); o nome é único por usuário e tela.` */
    filtros.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera nome, condições ou compartilhamento. Só o dono ou um supervisor (403).` */
    filtros.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui o filtro. Só o dono ou um supervisor (403).` */
    filtros.delete(req, res);
});

module.exports = router;
