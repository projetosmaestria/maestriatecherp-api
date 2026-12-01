var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var preferencias = require("../../controllers/geral/preferencias_usuario");

/* Preferências do próprio usuário no SAX Web (tamanho das letras); configuracao_grid_usuario, FORMULARIO 'SAXWEB:preferencias' */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Preferências do usuário logado: <code>tamanho_fonte</code> com o nível escolhido (<code>null</code> = segue o padrão do sistema), o padrão do sistema, o que vale e o percentual; e os níveis possíveis.` */
    preferencias.read(req, res);
});

router.put('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava o tamanho das letras do usuário logado: <code>{ tamanho_fonte: 'pequeno' | 'normal' | 'grande' | 'muito_grande' | null }</code> (<code>null</code> volta ao padrão do sistema).` */
    preferencias.update(req, res);
});

module.exports = router;
