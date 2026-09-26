var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var clienteContato = require("../../controllers/geral/cliente_contato");

/* GET contatos/endereços */
router.get('/', verificarjwt, (req, res) => {
    clienteContato.index(req, res);
});

/* GET contato/endereço */
router.get('/:id', verificarjwt, (req, res) => {
    clienteContato.read(req, res);
});

/* POST contato/endereço */
router.post('/', verificarjwt, (req, res) => {
    clienteContato.create(req, res);
});

/* PUT contato/endereço */
router.put('/:id', verificarjwt, (req, res) => {
    clienteContato.update(req, res);
});

/* DELETE contato/endereço */
router.delete('/:id', verificarjwt, async (req, res) => {
    clienteContato.delete(req, res);
});

module.exports = router;
