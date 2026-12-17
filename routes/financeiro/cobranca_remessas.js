var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/financeiro/cobranca_remessas');

/*
 * Financeiro > Recebimentos > Remessas de cobrança: consultas da tela das remessas CNAB da cobrança registrada pelo
 * SAX Web (gerar, baixar, descartar e importar retorno ficam em /cobranca_bancaria). Permissões: 113.01 (remessas) e
 * 145.01 (retornos). Rotas fixas antes de /:id.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Remessas de cobrança: <code>?texto=&situacao=GERADA|BAIXADA|DESCARTADA|todas&tipo=&banco=&gerada_de=&gerada_ate=&ids=&avancado=&colunas=&ordem=&offset=&limit=&somente_total=1</code>. Sem situacao, as descartadas ficam de fora. Exige 113.01.` */
	c.listar(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Catálogo do filtro avançado das remessas de cobrança.` */
	c.filtros(req, res);
});

router.get('/tipos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Tipos de recebimento com cobrança registrada por arquivo de remessa (CNAB 240 ou CNAB 400): banco, canal, ativo, próximo número de remessa e comandos na fila (entradas, alterações, baixas). Exige 113.01.` */
	c.tipos(req, res);
});

router.get('/retornos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Retornos importados: <code>?texto=&tipo=&banco=&importado_de=&importado_ate=&com_rejeitados=S&ids=&ordem=&direcao=&offset=&limit=&somente_total=1</code>. Exige 145.01.` */
	c.retornos(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Remessa com os títulos: movimento, nosso número, valor, vencimento e a situação atual do boleto. Exige 113.01.` */
	c.ler(req, res);
});

module.exports = router;
