var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var empresa = require("../../controllers/parametro/empresa_xkey");

/* Parâmetros e Configurações > Ativar ou atualizar empresa */
router.get('/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Dados da empresa e do cadastro da Xkey (pelo CNPJ) lado a lado (315.01). 404 sem cadastro na Xkey; 502 se ela não responder.' */
	empresa.read(req, res);
});
router.put('/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Atualiza a empresa com os campos escolhidos do cadastro da Xkey (315.03): { campos: ["cep", "endereco"] }. Os valores são lidos de novo na Xkey.' */
	empresa.update(req, res);
});

module.exports = router;
