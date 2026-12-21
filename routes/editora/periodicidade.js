const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const { periodicidade: c } = require('../../controllers/editora/cadastro');

/* Editora > Cadastro > Periodicidade (permissão 402). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periodicidades']
	   #swagger.description = 'Periodicidades (principal.editora_periodicidade) com a quantidade de periódicos. Filtros: texto, avancado, colunas, ordem, offset, limit, somente_total=1. Também usada pelos modais de busca.' */
	c.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periodicidades']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e limites dos campos.' */
	c.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periodicidades']
	   #swagger.description = 'Periodicidade com o uso (periódicos, planos, orçamentos e tabelas de preço). Exige 402.01.' */
	c.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periodicidades']
	   #swagger.description = 'Nova periodicidade: nome, periodo_dias (1 a 99999). Recusa (409) nome repetido, sem diferenciar maiúsculas. Exige 402.02.' */
	c.gravar(req, res, 0);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periodicidades']
	   #swagger.description = 'Altera (mesmo corpo do POST). Exige 402.03.' */
	c.gravar(req, res, Number(req.params.id) || 0);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periodicidades']
	   #swagger.description = 'Exclui (códigos separados por vírgula, tudo ou nada). Recusa (409) os em uso, listando o que os usa. Exige 402.04.' */
	c.delete(req, res);
});

module.exports = router;
