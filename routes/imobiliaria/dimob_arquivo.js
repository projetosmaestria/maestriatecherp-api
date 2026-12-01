var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var arquivo = require("../../controllers/imobiliaria/dimob_arquivo");

/* Imobiliária > Imposto de renda > Dimob (arquivo da Receita) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário e o ano-calendário inicial (ano passado). Exige 461.01.` */
    arquivo.opcoes(req, res);
});

router.get('/declarante/:filial', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do declarante do cadastro da empresa: CNPJ, razão social, endereço, número, cidade, UF e o código do município da Dimob (DIMOB_COD_MUNICIPIO, quando preenchido). Empresa não liberada: 404. Exige 461.01.` */
    arquivo.declarante(req, res);
});

router.post('/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Confere os dados (as validações do desktop, todas numa resposta 422) e devolve o resumo do arquivo: locações que entram, as sem valor no ano, os totais por mês e os avisos (municípios fora da tabela, nomes cortados, sem CPF/CNPJ, contrato sem data de início). Exige 461.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2025, cod_municipio: '7691', cpf_responsavel: '000.000.000-00', retificadora: 'N', recibo: 0, situacao_especial: 'N', data_situacao: '', tipo_situacao: 0 } } */
    arquivo.previa(req, res);
});

router.post('/gerar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera o arquivo DimobAAAA.txt da Receita (leiaute do SAX desktop: Header, R01, R02 com sequencial de 7 posições e T9; CRLF; ANSI/latin1) e registra a geração (log do desktop e histórico da ordem IRPF do ano). Mesmo corpo da prévia. Exige 461.01.` */
    arquivo.gerar(req, res);
});

module.exports = router;
