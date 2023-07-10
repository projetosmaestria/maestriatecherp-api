var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var forma_pagamento = require("../../controllers/financeiro/forma_pagamento");

/* GET formas de pagamento */
router.get('/', verificarjwt, (req, res) => {
	forma_pagamento.index(req, res);
});

/* GET forma de pagamento */
router.get('/:id', verificarjwt, (req, res) => {
	forma_pagamento.read(req, res);
});

/* PUT forma de pagamento */
router.put('/:id', verificarjwt, (req, res) => {
	forma_pagamento.update(req, res);
});

/* POST forma de pagamento */
router.post('/', verificarjwt, (req, res) => {
	forma_pagamento.create(req, res);
});

/* DELETE forma de pagamento */
router.delete('/:id', verificarjwt, async (req, res) => {
	forma_pagamento.delete(req, res);
});

module.exports = router;
