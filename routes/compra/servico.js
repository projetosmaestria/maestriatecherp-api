var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var servico = require("../../controllers/compra/servico");

/* GET servicos (listagem antiga, usada pela venda) */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Serviços'] */
	/* #swagger.description = `Serviços cadastrados (listagem antiga; para procurar, prefira GET /servico/busca). O token de integração exige a 013.01.` */
	servico.index(req, res);
});

router.get('/busca', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Serviços'] */
	/* #swagger.description = `Busca do modal compartilhado de serviços: <code>texto</code>, <code>ativo</code> (S, N ou todos; padrão S), <code>ordem</code> (recentes ou alfabetica), <code>codigos</code>, <code>offset</code>, <code>limit</code>. Devolve { total, data }.` */
	servico.busca(req, res);
});

router.get('/cadastro_padroes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Serviços'] */
	/* #swagger.description = `Listas do mini-cadastro de serviço (grupos; marcas e modelos quando a empresa exige) e se o usuário pode cadastrar (013.02).` */
	servico.cadastroPadroes(req, res);
});

/* GET servico */
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Serviços'] */
	servico.read(req, res);
});

/* PUT servico (013.03) */
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Serviços'] */
	servico.update(req, res);
});

/* POST servico (013.02) */
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Serviços'] */
	/* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Manutenção preventiva', grupo: 1, marca: 0, modelo: 0, valor: 0, garantia: 0, ativo: 'S', outro_codigo: '' } } */
	servico.create(req, res);
});

/* DELETE servico (013.04): um ou vários códigos separados por vírgula */
router.delete('/:id', verificarjwt, async (req, res) => {
	/* #swagger.tags = ['Serviços'] */
	servico.delete(req, res);
});

module.exports = router;
