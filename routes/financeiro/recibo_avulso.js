var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var recibo = require('../../controllers/financeiro/recibo_avulso');

router.get('/pessoa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Emissão de recibo']
	   #swagger.description = `Dados de quem paga ou recebe no recibo avulso (Recibo.pas): <b>origem</b> empresa (só as liberadas), cliente
	   (endereço de cobrança quando houver; exige 001.01), fornecedor (exige 002.01) ou colaborador, e <b>codigo</b>. Devolve nome, documento,
	   RG/IE, endereço, bairro, CEP, cidade e UF. Exige 071.01.` */
	recibo.pessoa(req, res);
});

router.get('/extenso', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Emissão de recibo']
	   #swagger.description = 'Valor por extenso (reais e centavos), o mesmo do recibo de contas a receber. Exige 071.01.' */
	recibo.extenso(req, res);
});

module.exports = router;
