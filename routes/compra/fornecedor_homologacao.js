var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var homologacao = require("../../controllers/compra/fornecedor_homologacao");

/* Homologação e documentos do fornecedor (Avaliação de fornecedores, etapa 3). Contrato em docs/avaliacao_fornecedores.md. */

router.get('/:fornecedor', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Homologação do fornecedor: situação, criticidade, categorias de compra que ele atende, documentos exigidos (pela parametrização) e entregues com a validade, e pendências (002.01 ou 1029.01).` */
    homologacao.show(req, res);
});
router.put('/:fornecedor', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava a homologação: <code>{ situacao: E|H|R, criticidade: ESTRATEGICO|ALAVANCAGEM|GARGALO|ROTINA, observacao }</code> (002.03). Homologar exige os documentos das categorias em dia; reprovar exige o motivo (422).` */
    homologacao.update(req, res);
});
router.post('/:fornecedor/documentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Anexa um documento: <code>{ documento_id, validade, observacao, arquivo: { nome, tipo: application/pdf|image/jpeg|image/png, conteudo: base64 } }</code>, até 5 MB (002.03). O arquivo vai para os anexos do fornecedor do SAX desktop.` */
    homologacao.criarDocumento(req, res);
});
router.put('/:fornecedor/documentos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a validade, a observação ou troca o arquivo do documento (002.03).` */
    homologacao.alterarDocumento(req, res);
});
router.delete('/:fornecedor/documentos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui o documento e o anexo dele (002.03).` */
    homologacao.excluirDocumento(req, res);
});
router.get('/:fornecedor/documentos/:id/arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Arquivo do documento (inline; <code>baixar=1</code> para download) (002.01 ou 1029.01).` */
    homologacao.arquivo(req, res);
});

module.exports = router;
