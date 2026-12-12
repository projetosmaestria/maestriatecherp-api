var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/crm/estrategia');

/*
 * CRM e BI > Cadastros > Estratégias (194). As permissões de gravação são conferidas no controller.
 */
var router = express.Router();

/* GET listagem (texto, situacao, empresa, ids, avancado, somente_total, colunas, ordem, offset, limit) */
router.get('/', verificarjwt, c.index);
/* GET filtros: campos, operadores e filtros prontos do filtro avançado */
router.get('/filtros', verificarjwt, c.filtros);
/* GET opcoes: empresas liberadas ao usuário e Status marcados como fase do CRM */
router.get('/opcoes', verificarjwt, c.opcoes);
router.get('/:id', verificarjwt, c.read);
router.post('/', verificarjwt, c.create);
router.put('/:id', verificarjwt, c.update);
router.delete('/:id', verificarjwt, c.delete);

module.exports = router;
