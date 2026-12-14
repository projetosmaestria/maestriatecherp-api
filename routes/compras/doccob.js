var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var doccob = require("../../controllers/compras/doccob");

router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Opções da importação DOCCOB (491.01): empresas liberadas, planos financeiros analíticos, centros de custo, tipos de pagamento e os padrões (data de lançamento de hoje e a competência do mês).` */
	doccob.opcoes(req, res);
});

router.post('/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lê o arquivo <code>{ nome, conteudo (base64), dados: { empresa, fornecedor, vencimentos, confirmar_existentes } }</code> (DOCCOB 3.0A, até 5 MB) sem gravar: documentos de cobrança com os conhecimentos e as notas, a situação de cada documento (será lançado, já lançado, excluído pela transportadora, sem valor, repetido), os conhecimentos já lançados como nota de entrada, o cliente de cada destinatário, a transportadora e a empresa sugeridas pelo CNPJ, a conferência com o total do arquivo (355) e os erros por linha. 422 sem documento válido. Exige 491.01.` */
	doccob.previa(req, res);
});

router.post('/importar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Importa o arquivo <code>{ nome, conteudo (base64), dados: { empresa, fornecedor, plano, centro_custo, tipo_pagamento, data_lancamento, competencia, vencimentos: { numero: AAAA-MM-DD }, confirmar_existentes } }</code> numa transação: cada documento de cobrança a lançar vira uma conta a pagar (documento COB + número, valor do documento, histórico com o arquivo e os conhecimentos). Documento já lançado só entra com <code>confirmar_existentes</code>. 422 com os problemas dos dados ou sem documento a lançar; 403 sem 491.01 ou pelo teto de gastos.` */
	doccob.importar(req, res);
});

module.exports = router;
