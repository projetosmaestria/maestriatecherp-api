var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/crm/lead_historico');

/*
 * CRM e BI > Histórico de leads (443 - Histórico de Leads): consulta das notas e do histórico automático de todos os
 * leads. Permissão 443.01 conferida no controller; a visibilidade dos leads (191.11, 191.12 e a empresa da estratégia)
 * vale em todos os endpoints.
 */
var router = express.Router();

/* GET listagem (443.01): texto, usuario, evento, midia, estrategia, lead, tipo (manual|automatico), contato_telefonico, data_de, data_ate, ids, avancado, somente_total, colunas, ordem, offset, limit */
router.get('/', verificarjwt, c.index);
/* GET filtros: campos, operadores e filtros prontos do filtro avançado e as colunas da grid */
router.get('/filtros', verificarjwt, c.filtros);

module.exports = router;
