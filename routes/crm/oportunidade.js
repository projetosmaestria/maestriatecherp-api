var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/crm/oportunidade');
var concorrentes = require('../../controllers/crm/oportunidade_concorrente');
var gerarPedido = require('../../controllers/crm/oportunidade_pedido');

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
/* GET funil de vendas (190.07): estrategia + filtros da listagem; colunas por fase com quantidade, valor e cartões */
router.get('/funil', verificarjwt, c.funil);
/* GET relatório (190.11): filtros e ordem da listagem + produtos, servicos, pedidos (1); até 3.000 oportunidades */
router.get('/relatorio', verificarjwt, c.relatorio);
router.get('/:id', verificarjwt, c.read);
/* GET resumo para a prévia da listagem */
router.get('/:id/resumo', verificarjwt, c.resumo);
/* GET/POST notas da oportunidade (POST com a 190.05) */
router.get('/:id/notas', verificarjwt, c.notas);
router.post('/:id/notas', verificarjwt, c.incluirNota);
/* POST gerar orçamento (tipo 1), O.S. (3) ou contrato (4) em aberto a partir da oportunidade (190.01 + 017.05; 409 com MULTIPLOS_PEDIDOS_OPORTUNIDADE = N) */
router.post('/:id/gerar', verificarjwt, gerarPedido.gerar);
/* PUT fase (prévia; 190.03) */
router.put('/:id/fase', verificarjwt, c.mudarFase);
/* GET/PUT concorrentes da oportunidade (PUT com a 190.03) */
router.get('/:id/concorrentes', verificarjwt, concorrentes.listar);
router.put('/:id/concorrentes', verificarjwt, concorrentes.gravar);
router.post('/', verificarjwt, c.create);
router.put('/:id', verificarjwt, c.update);
/* DELETE oportunidades (190.04; tudo ou nada, 409 com os vínculos); com tarefas ligadas, 409 confirmar_tarefas com a quantidade até vir ?tarefas=1 */
router.delete('/:id', verificarjwt, c.delete);

module.exports = router;
