var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var empresa = require("../../controllers/parametro/empresa");
var integracaoConciliadora = require("../../controllers/parametro/integracao_conciliadora");

/* GET empresas */
router.get('/', verificarjwt, (req, res) => {
	empresa.index(req, res);
});

/* GET logo da empresa (gravada pelo SAX desktop) */
router.get('/:id/logo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Retorna a logo da empresa em base64 (campo LOGOMARCA; na falta dela, LOGONFE). Responde 204 quando a empresa não tem logo.' */
	empresa.logo(req, res);
});

/* Integração com a Conciliadora (card "Conciliadora (cartões)" do Parâm. da Empresa) */
router.get('/:id/integracao_conciliadora', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Configuração da integração com a Conciliadora (tabela integracao_conciliadora do SAX desktop). Token e senha nunca são devolvidos: vêm só acesso_configurado e acesso_envio_configurado.' */
	integracaoConciliadora.obter(req, res);
});
router.put('/:id/integracao_conciliadora', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = `Grava a integração com a Conciliadora (permissão 315.03). Corpo: ativo (S/N), url, token, senha, id_empresa (RefoId, só números), estabelecimento, id_empresa_pix e estabelecimento_pix (juntos), valor_margem (≥ 0).<br>
	   Token e senha vazios mantêm os atuais. Responde 422 com a lista dos campos a revisar.` */
	integracaoConciliadora.salvar(req, res);
});
router.post('/:id/integracao_conciliadora/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Testa a conexão com a Conciliadora (permissão 315.03), só com consultas: meios de captura e pagamentos dos últimos 7 dias. Campos do corpo (url, token, id_empresa, estabelecimento, id_empresa_pix, estabelecimento_pix) substituem os gravados no teste.' */
	integracaoConciliadora.testar(req, res);
});
router.get('/:id/integracao_conciliadora/prontidao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'O que falta configurar para conciliar os cartões da empresa: integração, contas de taxa e antecipação nas contas movimento e produto/meio de captura nos cartões.' */
	integracaoConciliadora.prontidao(req, res);
});
router.get('/:id/integracao_conciliadora/produtos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Produtos da Conciliadora (GET /Produtos), para o cadastro do cartão. Guardados por 10 minutos.' */
	integracaoConciliadora.produtos(req, res);
});
router.get('/:id/integracao_conciliadora/meios_captura', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Meios de captura da Conciliadora (GET /MeiosCaptura), para o cadastro do cartão. Guardados por 10 minutos.' */
	integracaoConciliadora.meiosCaptura(req, res);
});

/* GET empresa */
router.get('/:id', verificarjwt, (req, res) => {
	empresa.read(req, res);
});

/* PUT empresa */
router.put('/:id', verificarjwt, (req, res) => {
	empresa.update(req, res);
});

/* POST empresa */
router.post('/', verificarjwt, (req, res) => {
	empresa.create(req, res);
});

/* DELETE empresa */
router.delete('/:id', verificarjwt, async (req, res) => {
	empresa.delete(req, res);
});

module.exports = router;
