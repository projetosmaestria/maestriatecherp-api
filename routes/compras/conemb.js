var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var conemb = require("../../controllers/compras/conemb");

router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Opções da importação CONEMB (466.01): empresas liberadas, planos de contas analíticos, centros de custo, formas e tipos de pagamento; com <code>empresa</code>, também as transações de entrada de conhecimento de transporte (tipo H) da empresa com as séries e se geram financeiro.` */
	conemb.opcoes(req, res);
});

router.get('/fornecedores', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Busca de fornecedores ativos por código, nome, fantasia ou CNPJ (<code>texto</code>, <code>limit</code> até 100). Exige 466.01.` */
	conemb.fornecedores(req, res);
});

router.get('/vendedores', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Busca de colaboradores (vendedor/comprador) ativos por código, nome ou apelido. Exige 466.01.` */
	conemb.vendedores(req, res);
});

router.post('/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lê o arquivo <code>{ nome, conteudo (base64), dados: { empresa, serie, fornecedor } }</code> (CONEMB 3.1, até 5 MB) sem gravar: conhecimentos com emitente/embarcador pelo CNPJ, os já lançados (com empresa e série), as notas da transportadora, sugestões do fornecedor e do embarcador e os erros por linha. 422 sem conhecimento válido. Exige 466.01.` */
	conemb.previa(req, res);
});

router.post('/importar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Importa o arquivo <code>{ nome, conteudo (base64), dados: { empresa, transacao, serie, fornecedor, remetente, vendedor, plano, centro_custo, forma, tipo_pagamento } }</code> numa transação: cada conhecimento ainda não lançado vira faturamento de entrada (cad_nf, mvto_cte), com as parcelas a pagar quando a transação gera financeiro e o vínculo e a coleta das notas da transportadora. 422 com os problemas do rodapé ou do teto de gastos. Exige 466.01.` */
	conemb.importar(req, res);
});

module.exports = router;
