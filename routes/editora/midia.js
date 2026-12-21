const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const { midia: c } = require('../../controllers/editora/cadastro');

/* Editora > Cadastro > Mídias (permissão 404). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Mídias']
	   #swagger.description = 'Mídias dos periódicos (principal.editora_midias) com a quantidade de planos de assinatura, periódicos e edições que as usam. Filtros: texto, avancado, colunas, ordem, offset, limit, somente_total=1. Também usada pelos modais de busca.' */
	c.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Mídias']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e limites dos campos.' */
	c.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Mídias']
	   #swagger.description = 'Mídia com os periódicos que a usam. Exige 404.01.' */
	c.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Mídias']
	   #swagger.description = 'Nova mídia: nome (até 255 caracteres). Recusa (409) mídia repetida, sem diferenciar maiúsculas. Exige 404.02.' */
	c.gravar(req, res, 0);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Mídias']
	   #swagger.description = 'Altera (mesmo corpo do POST). Exige 404.03.' */
	c.gravar(req, res, Number(req.params.id) || 0);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Mídias']
	   #swagger.description = 'Exclui (códigos separados por vírgula, tudo ou nada). Recusa (409) as usadas em planos de assinatura, periódicos ou edições, listando o uso. Exige 404.04.' */
	c.delete(req, res);
});

module.exports = router;
