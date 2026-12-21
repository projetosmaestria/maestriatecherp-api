const express = require('express');
const router = express.Router();
const prontaEntrega = require('../../controllers/integracao/demander_pronta_entrega');

/* Caminho da ServiceAPI do desktop para a pronta entrega da Demander: a Demander só troca o servidor
   (<API>/cnpj/<CNPJ>/sax/demander/ws-pronta-entrega). Mesmo comportamento de POST /integracao/demander/pronta-entrega. */
router.post('/ws-pronta-entrega', express.text({ type: () => true, limit: '20mb' }), (req, res) => {
    /* #swagger.ignore = true */
    prontaEntrega.receber(req, res);
});

module.exports = router;
