var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var rede_grupo = require("../../controllers/geral/rede_grupo");

/* GET redes de grupo */
router.get('/', verificarjwt, (req, res) => {
	rede_grupo.index(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	rede_grupo.filtros(req, res);
});

/* Logo / imagem da rede (script_redes_logo.sql) */
/* GET a imagem binária com o Content-Type; 204 sem logo; ETag/Last-Modified pela versão */
router.get('/:id/logo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = 'Logo / imagem da rede/grupo (binária). 204 quando não há logo; aceita ?v=<logo_versao> (cache longo) e If-None-Match (304).' */
	rede_grupo.logo(req, res);
});

/* PUT inclui ou troca a logo: { imagem: base64 } em JPG, PNG, WebP ou GIF até 1 MB (Alterar 351.03) */
router.put('/:id/logo', verificarjwt, (req, res) => {
	rede_grupo.logoGravar(req, res);
});

/* DELETE remove a logo (Alterar 351.03) */
router.delete('/:id/logo', verificarjwt, (req, res) => {
	rede_grupo.logoRemover(req, res);
});

/* GET rede de grupo */
router.get('/:id', verificarjwt, (req, res) => {
	rede_grupo.read(req, res);
});

/* PUT rede de grupo */
router.put('/:id', verificarjwt, (req, res) => {
	rede_grupo.update(req, res);
});

/* POST rede de grupo */
router.post('/', verificarjwt, (req, res) => {
	rede_grupo.create(req, res);
});

/* DELETE rede de grupo */
router.delete('/:id', verificarjwt, async (req, res) => {
	rede_grupo.delete(req, res);
});

module.exports = router;
