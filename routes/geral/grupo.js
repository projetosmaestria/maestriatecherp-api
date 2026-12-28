var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grupo = require("../../controllers/geral/grupo");

/* GET grupos */
router.get('/', verificarjwt, (req, res) => {
	grupo.index(req, res);
});

/* GET catálogo do filtro avançado da listagem (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	grupo.filtros(req, res);
});

/* GET integrações ligadas que mostram campos no cadastro (antes de /:id) */
router.get('/contexto', verificarjwt, (req, res) => {
	grupo.contexto(req, res);
});

/* Fotos do grupo (controllers/geral/grupo_fotos.js; gravam na hora) */
const fotos = require("../../controllers/geral/grupo_fotos");
router.get('/:id/fotos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Geral']
	   #swagger.description = 'Fotos do grupo de produtos, sem o conteúdo: { itens: [{ codigo, seq, descricao, tamanho, arquivo }], situacao } (situacao diz onde as fotos ficam gravadas). Exige 011.01.' */
	fotos.fotos(req, res);
});
router.post('/:id/fotos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Geral']
	   #swagger.consumes = ['multipart/form-data']
	   #swagger.description = 'Inclui uma foto no grupo (campos foto e descricao): JPG, PNG ou WEBP até 5 MB, gravada em JPG. 409 com a foto repetida, 422 com o arquivo inválido. Exige 011.03.' */
	fotos.fotoIncluir(req, res);
});
router.get('/:id/fotos/:foto', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Geral']
	   #swagger.description = 'Imagem de uma foto do grupo (JPG). <code>?largura=</code> devolve a miniatura. Exige 011.01.' */
	fotos.foto(req, res);
});
router.put('/:id/fotos/:foto', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Geral']
	   #swagger.description = 'Altera a descrição de uma foto do grupo ({ descricao }, até 50 caracteres). Exige 011.03.' */
	fotos.fotoAlterar(req, res);
});
router.delete('/:id/fotos/:foto', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Geral']
	   #swagger.description = 'Remove uma foto do grupo e renumera as demais. Exige 011.03.' */
	fotos.fotoRemover(req, res);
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
