const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const integracoes = require('../../controllers/parametro/integracoes');

/* Loja de integrações por empresa e menu "Integrações" do SAX Web (catálogo em utils/integracoes_catalogo.js) */

router.get('/catalogo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = `Catálogo da Loja de integrações para uma empresa liberada ao usuário (?empresa=; sem ela, a primeira liberada). Permissão 1013.01.<br>
	   Cada integração vem com ativada (registrada na loja ou ligada no desktop), ligada, web (refeita | a_refatorar | informativa | descontinuada | em_desenvolvimento), tela ou caminho_desktop.` */
	integracoes.catalogo(req, res);
});

router.get('/ativas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Integrações refeitas no SAX Web e ativadas em alguma empresa liberada ao usuário (menu &quot;Integrações&quot;). Só nomes, telas e empresas. Em &quot;chaves&quot; vão todas as integrações ativas, inclusive as ainda configuradas no SAX desktop (ex.: qive, precode, correios). <code>empresas_chaves</code> diz em quais empresas liberadas cada uma está ligada.' */
	integracoes.ativas(req, res);
});

router.post('/:chave/empresa/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Ativa a integração na loja para a empresa (só registra; permissão 1013.02). 422 para chave inexistente ou integração ainda não refeita no SAX Web ou em desenvolvimento; 404 para empresa não liberada.' */
	integracoes.ativar(req, res);
});

router.delete('/:chave/empresa/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Desativa a integração na loja (permissão 1013.02). 409 quando a integração está ligada na configuração dela: é preciso desligar lá antes.' */
	integracoes.desativar(req, res);
});

module.exports = router;
