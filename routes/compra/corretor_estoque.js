var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var corretor = require("../../controllers/compra/corretor_estoque");

/* GET listagem da tela Corretor de estoque */
router.get('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de estoque']
	// #swagger.description = 'texto, setor, tipo (E | M | B | Z), situacao (A | E | R), responsavel, com_diferenca (S | N), data_inicial, data_final, codigos (1,2,3), avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1. Permissão 379.01.'
	corretor.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de estoque']
	corretor.filtros(req, res);
});

/* GET setores (empresas liberadas), marcas e subgrupos do Novo corretor */
router.get('/opcoes', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de estoque']
	corretor.opcoes(req, res);
});

/* GET último balanço encerrado do setor (tipo Balanço) */
router.get('/balanco', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de estoque']
	// #swagger.description = 'setor: último balanço encerrado do setor, com os filtros (grupo, subgrupo, marca) e a quantidade de itens. Permissão 379.01.'
	corretor.balanco(req, res);
});

/* POST prévia das diferenças (não grava) */
router.post('/previa', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de estoque']
	// #swagger.description = '{ tipo (E | M | B), setor, grupo, subgrupo, marca, produtos: [códigos] }: diferenças entre o saldo do setor e a soma dos movimentos, com a conferencia para a confirmação. Permissão 379.01.'
	corretor.previa(req, res);
});

/* POST efetua a correção */
router.post('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de estoque']
	// #swagger.description = 'O corpo da prévia + { observacao, conferencia }. Corrige pela rotina única de estoque; 409 quando o estoque mudou desde a prévia, há outro corretor em processamento ou balanço aberto. Permissão 379.02 (tipo B só supervisor).'
	corretor.criar(req, res);
});

/* GET corretor com as diferenças, o movimento gerado e os produtos do filtro */
router.get('/:codigo/resumo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de estoque']
	corretor.detalhe(req, res);
});
router.get('/:codigo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Corretor de estoque']
	// #swagger.description = 'Corretor com as diferenças (quantidades na unidade do setor), o movimento gerado (TIPO C) e os produtos do filtro. Permissão 379.01.'
	corretor.detalhe(req, res);
});

module.exports = router;
