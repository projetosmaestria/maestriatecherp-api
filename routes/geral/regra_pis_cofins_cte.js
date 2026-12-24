const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/geral/regra_pis_cofins_cte');

/* Venda e Faturamento > Tributações > Regras de PIS/COFINS do CT-e (permissão 713). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de PIS/COFINS do CT-e']
	   #swagger.description = `Regras de PIS e COFINS do conhecimento de transporte (principal.regra_pis_cofins_cte), das mais novas para as mais
	   antigas, com as alíquotas, as condições do emitente e do destinatário, as UFs de fim, a empresa e quantos conhecimentos usam a regra.
	   Filtros: texto (descrição; número também no código; 2 letras na UF de fim), avancado, colunas, ordem, offset, limit, somente_total=1.
	   Só as regras de
	   todas as empresas e as das empresas liberadas ao usuário. Exige 713.01.` */
	regra.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de PIS/COFINS do CT-e']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos, empresas e as opções da tela (condições do emitente e do destinatário e UFs).' */
	regra.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de PIS/COFINS do CT-e']
	   #swagger.description = 'Regra completa (404 se é de empresa não liberada ao usuário): empresa, alíquotas de PIS e COFINS, condições do emitente e do destinatário, UFs de fim e o uso nos conhecimentos. Exige 713.01.' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de PIS/COFINS do CT-e']
	   #swagger.description = 'Nova regra (mesmo formato do GET /:id). Também recebe vigencia_inicio (AAAA-MM-DD, vazio = hoje). 201 gravada; 202 programada para a data ou aguardando aprovação. Recusa (409) a regra que valeria para o mesmo conhecimento que outra. 422 com empresa não liberada ao usuário. Exige 713.02.' */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de PIS/COFINS do CT-e']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST). 200 gravada; 202 programada ou aguardando aprovação; 409 se já há alteração pendente. 404 se a regra é de empresa não liberada ao usuário. Exige 713.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de PIS/COFINS do CT-e']
	   #swagger.description = 'Exclui as regras (códigos separados por vírgula, tudo ou nada) com as UFs. Recusa (409) também a regra com alteração pendente. Recusa (409) regra usada em conhecimentos. 404 com regra de empresa não liberada ao usuário. Exige 713.04.' */
	regra.delete(req, res);
});

module.exports = router;
