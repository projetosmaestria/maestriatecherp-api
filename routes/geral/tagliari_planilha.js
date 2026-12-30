const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const planilha = require('../../controllers/geral/tagliari_planilha');

/* Tagliari > Planilhas de emplacamento (permissão 1075). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tagliari - Planilhas de emplacamento']
	   #swagger.description = `Veículos emplacados (1075.01). Quem não é supervisor vê só os das sub-regiões em que é o vendedor. Filtros: texto (chassi, placa,
	   produto, modelo, proprietário, documento, cidade), mes_de e mes_ate (AAAA-MM), situacao (0 pendente, 1 vendido, 2 perdido), subregiao,
	   estado, chassis (separados por vírgula), avancado, colunas, ordem, offset, limit, somente_total=1. Devolve { total, situacoes, data }.` */
	planilha.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tagliari - Planilhas de emplacamento']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos (1075.01).' */
	planilha.filtros(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tagliari - Planilhas de emplacamento']
	   #swagger.description = 'Listas da tela: meses importados, estados, sub-regiões, situações e motivos (1075.01).' */
	planilha.opcoes(req, res);
});
router.post('/importacao/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tagliari - Planilhas de emplacamento']
	   #swagger.description = `Confere a planilha sem gravar (1075.02): { cabecalho: [títulos], linhas: [[células]], numeros: [linha na planilha] }, até 20.000 linhas.
	   Devolve { colunas, totais, meses, produtos_sem_subgrupo, linhas: [{ linha, chassi, resultado (novo, existe, erro), problemas, avisos }] }.` */
	planilha.conferir(req, res);
});
router.post('/importacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tagliari - Planilhas de emplacamento']
	   #swagger.description = 'Grava os emplacamentos novos da planilha (1075.02; mesmo corpo da prévia e { arquivo }). O chassi já gravado não é alterado.' */
	planilha.importar(req, res);
});
router.put('/lote', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tagliari - Planilhas de emplacamento']
	   #swagger.description = 'Altera o acompanhamento de vários emplacamentos, tudo ou nada (1075.03): { chassis: [], situacao, motivo, subregiao, observacoes }, até 1.000. Só muda o que vier no corpo.' */
	planilha.updateLote(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tagliari - Planilhas de emplacamento']
	   #swagger.description = 'Emplacamento completo pelo chassi (1075.01).' */
	planilha.read(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tagliari - Planilhas de emplacamento']
	   #swagger.description = 'Altera o acompanhamento do emplacamento (1075.03): { situacao, motivo (obrigatório na venda perdida), subregiao, observacoes }.' */
	planilha.update(req, res);
});

module.exports = router;
