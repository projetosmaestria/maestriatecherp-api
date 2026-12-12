var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var concorrente = require('../../controllers/crm/concorrente');

/*
 * CRM e BI: concorrentes (/crm_concorrente, permissão 193). Sem tela própria no SAX Web: cadastrados e alterados pela
 * busca da aba "Concorrentes" da oportunidade. As permissões de gravação são conferidas no controller.
 */
var router = express.Router();

/* GET listagem/busca (texto, ids, ordem, offset, limit, somente_total) */
router.get('/', verificarjwt, concorrente.index);
router.get('/:id', verificarjwt, concorrente.read);
router.post('/', verificarjwt, concorrente.create);
router.put('/:id', verificarjwt, concorrente.update);
router.delete('/:id', verificarjwt, concorrente.delete);

module.exports = router;
