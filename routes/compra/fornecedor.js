var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var fornecedor = require("../../controllers/compra/fornecedor");

/* GET fornecedors */
router.get('/', verificarjwt, (req, res) => {
	fornecedor.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	fornecedor.filtros(req, res);
});

/* GET opções do formulário que dependem da base (antes de /:id): opção do Simples para IBS/CBS */
router.get('/parametros', verificarjwt, (req, res) => {
	fornecedor.parametros(req, res);
});

/* GET fornecedor */
/* Prévia e "Mais ações" da listagem (controllers/compra/fornecedor_acoes.js) */
const acoes = require('../../controllers/compra/fornecedor_acoes');
router.get('/:id/resumo', verificarjwt, (req, res) => acoes.resumo(req, res));
router.get('/:id/credito', verificarjwt, (req, res) => acoes.credito(req, res));
router.get('/:id/compras', verificarjwt, (req, res) => acoes.compras(req, res));
router.get('/:id/vinculados', verificarjwt, (req, res) => acoes.vinculados(req, res));
router.get('/:id/contatos', verificarjwt, (req, res) => acoes.contatos(req, res));
router.get('/:id/saldos', verificarjwt, (req, res) => acoes.saldos(req, res));

/* Cópia dos fornecedores selecionados ou filtrados para o cadastro de clientes (controllers/compra/fornecedor_copia_cliente.js) */
const copiaCliente = require('../../controllers/compra/fornecedor_copia_cliente');
router.post('/copiar-clientes/previa', verificarjwt, (req, res) => copiaCliente.previa(req, res));
router.post('/copiar-clientes', verificarjwt, (req, res) => copiaCliente.copiar(req, res));

router.get('/:id', verificarjwt, (req, res) => {
	fornecedor.read(req, res);
});

/* PUT fornecedor */
router.put('/:id', verificarjwt, (req, res) => {
	fornecedor.update(req, res);
});

/* POST fornecedor */
router.post('/', verificarjwt, (req, res) => {
	fornecedor.create(req, res);
});

/* DELETE fornecedor */
router.delete('/:id', verificarjwt, async (req, res) => {
	fornecedor.delete(req, res);
});

module.exports = router;
