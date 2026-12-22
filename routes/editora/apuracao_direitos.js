const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const c = require('../../controllers/editora/apuracao_direitos');

/* Editora > Direitos autorais > Apuração (permissão 475). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Apuração de direitos autorais']
	   #swagger.description = 'Apurações das empresas liberadas. Filtros: texto, avancado, data_inicio, data_fim, empresa, situacao (PENDENTE ou COMISSIONADA), colunas, ordem, offset, limit, somente_total=1. Exige 475.01.' */
	c.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Apuração de direitos autorais']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos. Exige 475.01.' */
	c.filtros(req, res);
});
router.get('/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Apuração de direitos autorais']
	   #swagger.description = 'Calcula o período sem gravar: empresa, inicio, fim e produto (opcional). Devolve o resumo por autor e as primeiras 300 linhas. Exige 475.02.' */
	c.previa(req, res);
});
router.get('/duplicadas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Apuração de direitos autorais']
	   #swagger.description = 'Itens apurados mais de uma vez (mesma nota, título, produto, autor e parcela) que podem sair. Exige 475.01.' */
	c.duplicadas(req, res);
});
router.delete('/duplicadas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Apuração de direitos autorais']
	   #swagger.description = 'Exclui os itens repetidos sem comissão; fica um de cada. Exige 475.04.' */
	c.removerDuplicadas(req, res);
});
router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Apuração de direitos autorais']
	   #swagger.description = 'Itens apurados com o grupo e os totais. Filtros: apuracao, cliente, autor, produto, apuracao_inicio, apuracao_fim, emissao_inicio, emissao_fim, agrupar (nenhum, cliente, autor, emissao). Exige 475.05.' */
	c.relatorio(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Apuração de direitos autorais']
	   #swagger.description = 'Apuração com os itens e os totais; recebidas=S traz só as parcelas recebidas. Exige 475.01.' */
	c.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Apuração de direitos autorais']
	   #swagger.description = 'Apura as notas do período e grava. Recusa (422) quando não há nada a apurar. Exige 475.02.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, inicio: '2026-11-01', fim: '2026-11-30', produto: 0, descricao: '' } } */
	c.create(req, res);
});
router.post('/:id/refazer', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Apuração de direitos autorais']
	   #swagger.description = 'Recalcula os itens que ainda não têm comissão. Exige 475.03.' */
	c.refazer(req, res);
});
router.delete('/:ids', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Apuração de direitos autorais']
	   #swagger.description = 'Exclui apurações (códigos separados por vírgula, tudo ou nada). Recusa (409) as que já geraram comissão. Exige 475.04.' */
	c.delete(req, res);
});

module.exports = router;
