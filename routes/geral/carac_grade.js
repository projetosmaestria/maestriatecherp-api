var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var carac_grade = require("../../controllers/geral/carac_grade_cadastro");

/* GET características da grade */
router.get('/', verificarjwt, (req, res) => {
	carac_grade.index(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	require("../../controllers/geral/carac_grade_filtros").catalogo(req, res);
});

/* GET integrações ativas e ordem de uma característica nova */
router.get('/contexto', verificarjwt, (req, res) => {
	carac_grade.contexto(req, res);
});

/* GET variações com valor fora da lista e POST troca do valor antigo por um da lista */
router.get('/:id/fora_da_lista', verificarjwt, (req, res) => {
	carac_grade.foraDaLista(req, res);
});
router.post('/:id/substituir', verificarjwt, (req, res) => {
	carac_grade.substituir(req, res);
});

/* GET características da grade */
router.get('/:id', verificarjwt, (req, res) => {
	carac_grade.read(req, res);
});

/* PUT características da grade */
router.put('/:id', verificarjwt, (req, res) => {
	carac_grade.update(req, res);
});

/* POST características da grade */
router.post('/', verificarjwt, (req, res) => {
	carac_grade.create(req, res);
});

/* DELETE características da grade */
router.delete('/:id', verificarjwt, async (req, res) => {
	carac_grade.delete(req, res);
});

module.exports = router;
