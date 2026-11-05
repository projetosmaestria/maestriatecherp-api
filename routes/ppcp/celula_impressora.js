const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const celulaImpressora = require('../../controllers/ppcp/celula_impressora');

const router = express.Router();

/* GET impressora da célula de trabalho do usuário logado (cad_vend.CELULA_TRABALHO) */
router.get('/usuario', verificarjwt, (req, res) => celulaImpressora.doUsuario(req, res));

/* POST envia a etiqueta da operação para a impressora de rede da célula do usuário (a API abre a conexão) */
router.post('/imprimir', verificarjwt, (req, res) => celulaImpressora.imprimir(req, res));

module.exports = router;
