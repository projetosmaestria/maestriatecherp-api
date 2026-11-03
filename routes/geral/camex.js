var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var camex = require("../../controllers/geral/camex");

/* Vendas > Tributações > Tabela Camex (controllers/geral/camex.js) */

/* GET /camex — listagem (filtros, filtro avançado, colunas) */
router.get('/', verificarjwt, (req, res) => {
    camex.index(req, res);
});

/* GET /camex/filtros — catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    camex.filtros(req, res);
});

/* GET /camex/versao — versão da tabela (scripts executados pelo SAX desktop) */
router.get('/versao', verificarjwt, (req, res) => {
    camex.versao(req, res);
});

/* GET /camex/exclusao/:ids — produtos importados afetados pela exclusão */
router.get('/exclusao/:ids', verificarjwt, (req, res) => {
    camex.exclusao(req, res);
});

/* GET /camex/:id */
router.get('/:id', verificarjwt, (req, res) => {
    camex.read(req, res);
});

/* POST /camex */
router.post('/', verificarjwt, (req, res) => {
    camex.create(req, res);
});

/* PUT /camex/:id */
router.put('/:id', verificarjwt, (req, res) => {
    camex.update(req, res);
});

/* DELETE /camex/:ids (vários separados por vírgula) */
router.delete('/:id', verificarjwt, (req, res) => {
    camex.delete(req, res);
});

module.exports = router;
