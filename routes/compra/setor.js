var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grupo = require("../../controllers/compra/setor");

/* GET grupos */
router.get('/', verificarjwt, (req, res) => {
	grupo.index(req, res);
});

/* GET catálogo do filtro avançado da listagem (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	grupo.filtros(req, res);
});

/* GET empresas liberadas ao usuário, com o nome pelo parâmetro EXIBIR_NOME_FILIAL (antes de /:id) */
router.get('/empresas', verificarjwt, (req, res) => {
	grupo.empresas(req, res);
});

/* GET grupo */
router.get('/:id', verificarjwt, (req, res) => {
	grupo.read(req, res);
});

/* PUT grupo */
router.put('/:id', verificarjwt, (req, res) => {
	grupo.update(req, res);
});

/* POST grupo */
router.post('/', verificarjwt, (req, res) => {
	grupo.create(req, res);
});

/* DELETE grupo */
router.delete('/:id', verificarjwt, async (req, res) => {
	grupo.delete(req, res);
});

module.exports = router;
