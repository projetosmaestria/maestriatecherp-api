const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const meta = require('../../controllers/vendas/meta_venda');

/*
 * Venda e Faturamento > Cadastros > Metas de vendas (permissão 393). As rotas fixas vêm antes de /:id.
 * O Dashboard de vendedores continua lendo as metas por /metas; o Dashboard de metas (393.06) fica em /:id/dashboard.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = `Metas (principal.metas) com o período, a empresa e os totais dos vendedores e departamentos, das mais recentes para as mais
	   antigas. Filtros: texto (descrição, empresa, vendedor ou transação; número também no código), situacao (S ativas, N inativas), avancado, colunas,
	   ordem, offset, limit, somente_total=1. Exige 393.01.` */
	meta.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as empresas.' */
	meta.filtros(req, res);
});
router.get('/busca/:lista', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = 'Busca de vendedores, departamentos (ativos) ou transações (?filial=): texto, offset, limit. Devolve { total, data: [{ codigo, aux, nome, detalhe }] }.' */
	meta.busca(req, res);
});

// Metas no Dashboard de vendedores (721.01 ou 393.06): meta e realizado do mês e do ano
router.get('/periodo', verificarjwt, (req, res) => {
	meta.periodo(req, res);
});

router.get('/dashboard/metas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = 'Metas para o seletor do Dashboard de metas (empresas liberadas; sem a 033.17 só as com meta do próprio vendedor), as mais recentes primeiro, e a vigente hoje em atual. Exige 393.06.' */
	meta.dashboardMetas(req, res);
});
router.get('/:id/dashboard', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = `Dashboard de metas: realizado por vendedor e por departamento (meta, vendas, devoluções, percentual, esperado até
	   hoje em dias úteis, projeção, necessário por dia), totais e a série diária acumulada × meta. Filtros: empresa (só as liberadas; a meta de uma
	   empresa fixa a empresa), vendedor, serie (vendedor:<código> | departamento:<código>). Sem a 033.17 só o próprio vendedor. Exige 393.06.` */
	meta.dashboard(req, res);
});
router.get('/:id/dashboard/notas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = 'Notas (vendas e devoluções) que compõem o realizado da meta, com os valores considerados. Filtros: vendedor, departamento, dia, empresa. Até 2.000 notas. Exige 393.06.' */
	meta.dashboardNotas(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = 'Meta completa: período, empresa, cálculo, vendedores e departamentos com o valor, transações. Exige 393.01.' */
	meta.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = 'Nova meta (mesmo formato do GET /:id). Recusa (409) a meta cujo período se sobrepõe a outra da mesma empresa ou de todas. Exige 393.02.' */
	meta.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = 'Altera a meta (mesmo corpo do POST). Exige 393.03.' */
	meta.update(req, res);
});
router.patch('/:id/situacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = 'Ativa ou inativa as metas (códigos separados por vírgula; corpo { ativo: &quot;S&quot; | &quot;N&quot; }), tudo ou nada. Exige 393.03.' */
	meta.situacao(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Metas de vendas']
	   #swagger.description = 'Exclui as metas (códigos separados por vírgula, tudo ou nada), com os vendedores, os departamentos e as transações. Exige 393.04.' */
	meta.delete(req, res);
});

module.exports = router;
