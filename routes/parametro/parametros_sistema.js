var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var parametros = require("../../controllers/parametro/parametros_sistema");

/* Parâmetros > Parâmetros do sistema: parâmetros do desktop usados pelas telas, por assunto (sistema e por empresa) */
router.get('/', verificarjwt, (req, res) => parametros.index(req, res));
router.get('/empresa/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Parâmetros da empresa por assunto (Empresas > Parâmetros da empresa > Regras das telas), com os valores gravados. <code>filial_login</code> = empresa cujos parâmetros valem neste login; <code>assistente_endereco</code> = endereço para conectar o Claude ou o ChatGPT, ou null com os assistentes de IA desligados neste servidor. Empresa inexistente ou não liberada ao usuário: 404.' */
	parametros.empresa(req, res);
});
router.put('/sistema', verificarjwt, (req, res) => parametros.gravarSistema(req, res));
router.put('/empresa/:filial', verificarjwt, (req, res) => parametros.gravarEmpresa(req, res));

module.exports = router;
