var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var preferencia = require("../../controllers/geral/grid_preferencia");

/* Colunas que cada usuário escolhe exibir nas grids de listagem do SAX Web (configuracao_grid_usuario, FORMULARIO 'SAXWEB:<tela>') */

router.get('/:tela', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Colunas possíveis da grid da <code>tela</code> (ex.: produtos), com rótulo, tipo, se são padrão ou fixas e o campo da linha (<code>dado</code>); as colunas padrão; e as escolhidas pelo usuário (<code>null</code> = padrão). Colunas restritas (ex.: custos) só para quem tem a permissão.` */
    preferencia.read(req, res);
});

router.put('/:tela', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava as colunas escolhidas, na ordem: <code>{ colunas: ['produto', 'preco', ...] }</code>. Só chaves do catálogo; as fixas entram sempre. Igual ao padrão, apaga a preferência.` */
    preferencia.update(req, res);
});

router.delete('/:tela', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Volta às colunas padrão da tela (apaga a preferência do usuário).` */
    preferencia.delete(req, res);
});

module.exports = router;
