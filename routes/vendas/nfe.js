var express = require('express');
var router = express.Router();
var nfe = require("../../controllers/vendas/nfe");

/* GET nfe */
router.get('/:nota/:tipo', (req, res) => {
	nfe.download(req, res);
});

module.exports = router;