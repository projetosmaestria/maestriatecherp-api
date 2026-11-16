var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grade = require("../../controllers/geral/grade_cadastro");

/* GET grades */
router.get('/', verificarjwt, (req, res) => {
	grade.index(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	require("../../controllers/geral/grade_filtros").catalogo(req, res);
});

/* GET composição e serviços de várias grades (relatório em PDF da listagem) */
router.get('/composicoes', verificarjwt, (req, res) => {
	require("../../controllers/geral/grade_acoes").composicoes(req, res);
});

/* GET prévia da listagem e consultas do "Mais ações" */
router.get('/:id/resumo', verificarjwt, (req, res) => {
	require("../../controllers/geral/grade_acoes").resumo(req, res);
});
router.get('/:id/subprodutos', verificarjwt, (req, res) => {
	require("../../controllers/geral/grade_acoes").subprodutos(req, res);
});
router.get('/:id/processos', verificarjwt, (req, res) => {
	require("../../controllers/geral/grade_acoes").processos(req, res);
});

/* Formulário da grade (controllers/geral/grade_extras.js): fotos, preços por tabela, cópias */
const extras = () => require("../../controllers/geral/grade_extras");
// Arquivo da foto sem token (para <img>), como GET /produto/foto/arquivo/:codigo
router.get('/foto/arquivo/:codigo', (req, res) => extras().fotoArquivo(req, res));
router.get('/:id/fotos', verificarjwt, (req, res) => extras().fotoListar(req, res));
router.post('/:id/fotos', verificarjwt, (req, res) => extras().fotoEnviar(req, res));
router.put('/:id/fotos/ordem', verificarjwt, (req, res) => extras().fotoOrdenar(req, res));
router.delete('/:id/fotos/:foto', verificarjwt, (req, res) => extras().fotoRemover(req, res));
router.get('/:id/precos', verificarjwt, (req, res) => extras().precosListar(req, res));
router.get('/:id/precos/:tabela', verificarjwt, (req, res) => extras().precosLer(req, res));
router.post('/:id/precos/:tabela/simular', verificarjwt, (req, res) => extras().precosSimular(req, res));
router.get('/:id/unidades', verificarjwt, (req, res) => extras().unidades(req, res));
router.get('/:id/etiquetas', verificarjwt, (req, res) => extras().etiquetas(req, res));

/* GET grade */
router.get('/:id', verificarjwt, (req, res) => {
	grade.read(req, res);
});

/* PUT grade */
router.put('/:id', verificarjwt, (req, res) => {
	grade.update(req, res);
});

/* POST grade */
router.post('/', verificarjwt, (req, res) => {
	grade.create(req, res);
});

/* DELETE grade */
router.delete('/:id', verificarjwt, async (req, res) => {
	grade.delete(req, res);
});

module.exports = router;
