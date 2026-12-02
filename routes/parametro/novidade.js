var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var novidade = require('../../controllers/parametro/novidade');

/*
 * Novidades do SAX Web (Parâmetros e Configurações > Novidades e o modal ao entrar num módulo).
 * Rotas fixas antes de /:id.
 */

/* GET novidades no ar que o usuário ainda não viu no módulo (modal) */
router.get('/pendentes', verificarjwt, (req, res) => {
	// #swagger.tags = ['Novidades']
	novidade.pendentes(req, res);
});

/* POST marca novidades como vistas pelo usuário */
router.post('/vistas', verificarjwt, (req, res) => {
	// #swagger.tags = ['Novidades']
	novidade.vistas(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	// #swagger.tags = ['Novidades']
	novidade.filtros(req, res);
});

/* GET print de uma novidade */
router.get('/:id/imagem/:imagem', verificarjwt, (req, res) => {
	// #swagger.tags = ['Novidades']
	novidade.imagem(req, res);
});

/* GET listagem */
router.get('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Novidades']
	novidade.index(req, res);
});

/* GET novidade */
router.get('/:id', verificarjwt, (req, res) => {
	// #swagger.tags = ['Novidades']
	novidade.read(req, res);
});

/* POST novidade */
router.post('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Novidades']
	novidade.create(req, res);
});

/* PUT novidade */
router.put('/:id', verificarjwt, (req, res) => {
	// #swagger.tags = ['Novidades']
	novidade.update(req, res);
});

/* DELETE novidades (códigos separados por vírgula) */
router.delete('/:id', verificarjwt, (req, res) => {
	// #swagger.tags = ['Novidades']
	novidade.delete(req, res);
});

module.exports = router;
