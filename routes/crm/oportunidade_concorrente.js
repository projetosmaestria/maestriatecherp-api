var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var concorrentes = require('../../controllers/crm/oportunidade_concorrente');

/*
 * Concorrentes da oportunidade do CRM (/crm_oportunidade/:id/concorrentes): lidos e gravados pela aba "Concorrentes"
 * do cadastro de oportunidade. Gravar exige 190.03 (conferida no controller).
 */
var router = express.Router();

router.get('/:id/concorrentes', verificarjwt, concorrentes.listar);
router.put('/:id/concorrentes', verificarjwt, concorrentes.gravar);

module.exports = router;
