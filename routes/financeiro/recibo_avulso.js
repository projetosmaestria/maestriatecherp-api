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

router.get('/modelo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Emissão de recibo']
	   #swagger.description = 'Se a <b>empresa</b> tem o recibo configurado em Parâmetros > Configuração do recibo. Exige 071.01.' */
	/* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', example: 1 } */
	recibo.modelo(req, res);
});

router.post('/documento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Emissão de recibo']
	   #swagger.description = `Recibo com o texto configurado na empresa e as tags trocadas pelos dados da tela: { forma (H = HTML, M = texto), texto }.
	   422 quando a empresa não tem o recibo configurado. Não grava nada. Exige 071.01.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, valor: 150, extenso: 'cento e cinquenta reais', referente: 'serviço', data: '05/03/2026', data_extenso: '5 de março de 2026', pagador: { nome: 'Fulano' }, recebedor: { nome: 'Empresa' } } } */
	recibo.documento(req, res);
});

module.exports = router;
