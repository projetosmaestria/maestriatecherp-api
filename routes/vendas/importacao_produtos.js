const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const importacao = require('../../controllers/vendas/importacao_produtos');

/* Venda e Faturamento > Utilitários > Importação de Produtos (009.02; 011.02/012.02/010.02 para criar grupo/subgrupo/marca). */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Importação de Produtos']
	   #swagger.description = 'Colunas da planilha modelo (A..O), tipos de produto, limite de linhas e se o usuário pode criar grupo (011.02), subgrupo (012.02) e marca (010.02). Exige 009.02.' */
	importacao.opcoes(req, res);
});
router.post('/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Importação de Produtos']
	   #swagger.description = 'Confere as linhas da planilha ({ linhas: [[A..O]], numeros: [linha na planilha] }) com os cadastros, sem gravar:
	   situação de cada linha (novo, existente, erro), avisos (NCM não cadastrado) e os grupos, subgrupos, marcas e unidades que serão criados. Exige 009.02.' */
	importacao.previa(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Importação de Produtos']
	   #swagger.description = 'Importa as linhas novas (mesmo corpo da prévia), numa transação: cria grupos, subgrupos, marcas e unidades que faltam e os produtos com a unidade base. Exige 009.02 (e 011.02/012.02/010.02 quando cria).' */
	importacao.importar(req, res);
});

module.exports = router;
