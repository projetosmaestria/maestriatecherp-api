var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/crm/status_oportunidade');

/*
 * CRM e BI > Configurações > Status de oportunidades (1049). As permissões de gravação são conferidas no controller.
 */
var router = express.Router();

/* GET listagem (texto, situacao A/E, ids, avancado, somente_total, colunas, ordem, offset, limit) */
router.get('/', verificarjwt, c.index);
/* GET filtros: campos, operadores e filtros prontos do filtro avançado */
router.get('/filtros', verificarjwt, c.filtros);
router.get('/:id', verificarjwt, c.read);
router.post('/', verificarjwt, c.create);
router.put('/:id', verificarjwt, c.update);
router.delete('/:id', verificarjwt, c.delete);

module.exports = router;
