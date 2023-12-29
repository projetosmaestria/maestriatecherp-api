var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var status = require("../../controllers/vendas/status");

/* GET status */
router.get('/', (req, res) => {
	status.index(req, res);
});

/* PUT status */
router.put('/', verificarjwt, (req, res) => {
	console.log()
	status.update_os(req, res);
});

module.exports = router;
