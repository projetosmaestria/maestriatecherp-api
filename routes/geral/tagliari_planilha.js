var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var subgrupo = require("../../controllers/geral/tagliari_planilha");

/* GET tagliari_planilha */
router.get('/planilha:filename', verificarjwt, (req, res) => {
	subgrupo.download(req, res);
});

/* POST tagliari_planilha */
router.post('/planilha', verificarjwt, (req, res) => {
	subgrupo.upload(req, res);
});

/* GET tagliari_planilha */
router.get('/', verificarjwt, (req, res) => {
	subgrupo.index(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	subgrupo.read(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	subgrupo.update(req, res);
});

module.exports = router;
