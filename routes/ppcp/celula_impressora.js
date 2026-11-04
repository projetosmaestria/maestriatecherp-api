const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const celulaImpressora = require('../../controllers/ppcp/celula_impressora');

const router = express.Router();

/* GET impressora da célula de trabalho do usuário logado (cad_vend.CELULA_TRABALHO) */
router.get('/usuario', verificarjwt, (req, res) => celulaImpressora.doUsuario(req, res));

module.exports = router;
