var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/crm/oportunidade');
var concorrentes = require('../../controllers/crm/oportunidade_concorrente');

/*
 * CRM e BI > Oportunidades (190). As permissões de gravação são conferidas no controller.
 */
var router = express.Router();

/* GET listagem (texto, situacao, estrategia, fase, colaborador, responsavel, status, probabilidade, data_campo, data_de, data_ate, ids, avancado, somente_total, colunas, ordem, offset, limit) */
router.get('/', verificarjwt, c.index);
/* GET filtros: campos, operadores e filtros prontos do filtro avançado */
router.get('/filtros', verificarjwt, c.filtros);
/* GET opcoes: estratégias com as fases, status, eventos, tipos de nota, padrões por empresa e o que o usuário pode escolher */
router.get('/opcoes', verificarjwt, c.opcoes);
/* GET tabelas de preço para os produtos (do cliente, senão do colaborador, senão todas) */
router.get('/tabelas', verificarjwt, c.tabelas);
/* POST preços dos produtos e serviços (serviço de preço de Vendas; só lê) */
router.post('/precos', verificarjwt, c.precos);
router.get('/:id', verificarjwt, c.read);
/* GET resumo para a prévia da listagem */
router.get('/:id/resumo', verificarjwt, c.resumo);
/* GET/POST notas da oportunidade (POST com a 190.05) */
router.get('/:id/notas', verificarjwt, c.notas);
router.post('/:id/notas', verificarjwt, c.incluirNota);
/* PUT fase (prévia; 190.03) */
router.put('/:id/fase', verificarjwt, c.mudarFase);
/* GET/PUT concorrentes da oportunidade (PUT com a 190.03) */
router.get('/:id/concorrentes', verificarjwt, concorrentes.listar);
router.put('/:id/concorrentes', verificarjwt, concorrentes.gravar);
router.post('/', verificarjwt, c.create);
router.put('/:id', verificarjwt, c.update);
router.delete('/:id', verificarjwt, c.delete);

module.exports = router;
