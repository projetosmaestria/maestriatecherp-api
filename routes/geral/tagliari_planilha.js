var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var planilha = require("../../controllers/geral/tagliari_planilha");

/* GET tagliari_planilha */
router.get('/planilha/:filename', /*verificarjwt,*/ (req, res) => {
	planilha.download(req, res);
});

/* GET tagliari_planilha/planilha/:filename/:subregiao_id? */
router.get('/planilha/:filename/:subregiao_id?', /*verificarjwt,*/ (req, res) => {
    planilha.download(req, res);
});

/* POST tagliari_planilha */
router.post('/planilha', verificarjwt, (req, res) => {
	planilha.upload(req, res);
});

/* GET tagliari_planilha */
router.get('/meses', verificarjwt, (req, res) => {
	planilha.meses(req, res);
});

/* GET tagliari_planilha */
router.get('/', verificarjwt, (req, res) => {
	planilha.index(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	planilha.read(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	planilha.update(req, res);
});

module.exports = router;
