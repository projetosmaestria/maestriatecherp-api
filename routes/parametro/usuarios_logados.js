var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var usuarios = require("../../controllers/parametro/usuarios_logados");

/* Parâmetros e Configurações > Usuários logados */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Acessos do SAX desktop (065.01): usuário, módulo, IP, última vez visto e situação (ONLINE, HOJE, ONTEM, ANTES), com o total e o limite da licença por módulo.' */
	usuarios.index(req, res);
});
router.delete('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Limpa todos os acessos e a última liberação de licença de cada empresa. Só supervisor ou acesso restrito.' */
	usuarios.limpar(req, res);
});
router.get('/conexoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Conexões abertas nos bancos da empresa (065.01). O comando SQL só é devolvido ao supervisor; da_api marca as do SAX Web.' */
	usuarios.conexoes(req, res);
});
router.delete('/conexoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Encerra conexões dos bancos da empresa: { ids: [12, 15] }. Só supervisor ou acesso restrito; as da API e as de outros clientes são ignoradas.' */
	usuarios.encerrar(req, res);
});

module.exports = router;
