var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var transacao = require("../../controllers/geral/transacoes");

/* GET transação */
router.get('/', verificarjwt, (req, res) => {
    transacao.index(req, res);
});

/* GET catálogo do filtro avançado da listagem e empresas liberadas (nome pelo parâmetro EXIBIR_NOME_FILIAL) */
router.get('/filtros', verificarjwt, (req, res) => transacao.filtros(req, res));
router.get('/empresas', verificarjwt, (req, res) => transacao.empresas(req, res));

/* GET catálogo do formulário (seções, campos, opções, só consulta) e contexto das regras da empresa (?filial=) */
router.get('/campos', verificarjwt, (req, res) => transacao.campos(req, res));

/* GET CFOP do documento para o CFOP relacional (?cfop=5102: final de 3 dígitos e descrição da regra de mesmo final) */
router.get('/cfop_documento', verificarjwt, (req, res) => transacao.cfopDocumento(req, res));

/* GET resumo para a prévia da listagem (pelo ID) */
router.get('/:id/resumo', verificarjwt, (req, res) => transacao.resumo(req, res));

/* POST duplicar a transação (mesma empresa, código seguinte) */
router.post('/:id/duplicar', verificarjwt, (req, res) => transacao.duplicar(req, res));

/* GET todas as configurações da transação (pelo ID) */
router.get('/:id/configuracoes', verificarjwt, transacao.configuracoes);

/* GET transação (pelo ID; o código se repete entre filiais) */
router.get('/:id', verificarjwt, (req, res) => {
    transacao.read(req, res);
});

/* PUT transacao */
router.put('/:id', verificarjwt, (req, res) => {
    transacao.update(req, res);
});

/* POST transacao */
router.post('/', verificarjwt, (req, res) => {
    transacao.create(req, res);
});

/* DELETE transacao */
router.delete('/:id', verificarjwt, async (req, res) => {
    transacao.delete(req, res);
});

router.get('/:id/series', verificarjwt, transacao.getSeriesByTransacao);

router.get('/:id/cfops', verificarjwt, transacao.getCfopsByTransacao);

module.exports = router;
