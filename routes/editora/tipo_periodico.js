const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const { tipoPeriodico: c } = require('../../controllers/editora/cadastro');

/* Editora > Cadastro > Tipo de periódico (permissão 401). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Tipos de periódico']
	   #swagger.description = 'Tipos de periódico (principal.editora_tipoperiodico) com a quantidade de periódicos. Filtros: texto, avancado, colunas, ordem, offset, limit, somente_total=1. Também usada pelos modais de busca.' */
	c.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Tipos de periódico']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e limites dos campos.' */
	c.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Tipos de periódico']
	   #swagger.description = 'Tipo de periódico com os periódicos que o usam. Exige 401.01.' */
	c.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Tipos de periódico']
	   #swagger.description = 'Novo tipo: nome, data_inicio (AAAA-MM-DD), observacoes. Recusa (409) nome repetido, sem diferenciar maiúsculas. Exige 401.02.' */
	c.gravar(req, res, 0);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Tipos de periódico']
	   #swagger.description = 'Altera (mesmo corpo do POST). Exige 401.03.' */
	c.gravar(req, res, Number(req.params.id) || 0);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Tipos de periódico']
	   #swagger.description = 'Exclui (códigos separados por vírgula, tudo ou nada). Recusa (409) os em uso, listando o que os usa. Exige 401.04.' */
	c.delete(req, res);
});

module.exports = router;
