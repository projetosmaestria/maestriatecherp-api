const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const c = require('../../controllers/ppcp/retrabalho_classificacao');

// PPCP > Retrabalhos > Classificações: consulta liberada a quem está logado; gravação com a 1048 (.02/.03/.04)

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string' } */
	/* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ou N' } */
	c.listar(req, res);
});
router.get('/:id', verificarjwt, (req, res) => { /* #swagger.tags = ['PPCP'] */ c.ler(req, res); });
router.post('/', verificarjwt, (req, res) => { /* #swagger.tags = ['PPCP'] */ c.criar(req, res); });
router.put('/:id', verificarjwt, (req, res) => { /* #swagger.tags = ['PPCP'] */ c.alterar(req, res); });
router.delete('/:id', verificarjwt, (req, res) => { /* #swagger.tags = ['PPCP'] */ c.excluir(req, res); });

module.exports = router;
