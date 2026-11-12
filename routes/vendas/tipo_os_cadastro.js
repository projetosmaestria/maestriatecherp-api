const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const tipo = require('../../controllers/vendas/tipo_os_cadastro');

/* Venda e Faturamento > Cadastros > Tipos de OS (permissão 058). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de OS']
	   #swagger.description = 'Tipos de ordem de serviço (publico.tipos_os) em ordem de descrição. Filtros: texto (descrição; número também no código), avancado, colunas, ordem, offset, limit, somente_total=1. Exige 058.01.' */
	tipo.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de OS']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos.' */
	tipo.filtros(req, res);
});
router.get('/status', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de OS']
	   #swagger.description = 'Status (publico.cad_status) para a lista do tipo: texto, todos=1 (inclui inativos), offset, limit. Cor em #RRGGBB. Exige 058.01.' */
	tipo.status(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de OS']
	   #swagger.description = 'Tipo de OS com a lista de status (ordem, obrigatório) e a quantidade de OS. Exige 058.01.' */
	tipo.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de OS']
	   #swagger.description = 'Novo: descricao, exigir_laudo, exigir_status (S/N), status: [{ status, obrigatorio }] (com exigir_status). Recusa (409) descrição repetida. Exige 058.02.' */
	tipo.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de OS']
	   #swagger.description = 'Altera (mesmo corpo do POST). Quem continua na lista de status mantém a ordem (ITEM) que tinha. Exige 058.03.' */
	tipo.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de OS']
	   #swagger.description = 'Exclui (códigos separados por vírgula, tudo ou nada) com a lista de status. Recusa (409) os usados em OS. Exige 058.04.' */
	tipo.delete(req, res);
});

module.exports = router;
