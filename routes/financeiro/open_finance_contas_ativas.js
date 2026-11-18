var express = require('express');
var router = express.Router();
var verificarTokenApi = require('../../middlewares/verificar_token_api');
var contasAtivas = require('../../controllers/financeiro/open_finance_contas_ativas');

/* GET Contas ativas no Open Finance da empresa (consulta do xkey chamados) */
router.get('/', verificarTokenApi, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "tokenApiSax": [] }] */
    /* #swagger.description = `Contas movimento ativas no Open Finance da empresa (ct_mvto com ATIVA = S, OPEN_FINANCE = 1 e vinculada),
        agrupadas por filial, com razão social, nome fantasia, CNPJ e o nome, banco, agência e conta de cada conta.
        Não devolve hash nem identificadores do Open Finance.<br><br>
        Usada pela tela "Open Finance" do xkey chamados, sem login: <code>GET /cnpj/&lt;cnpj&gt;/open_finance_contas_ativas</code>
        com o header <code>token-api-sax</code> igual ao token_api da empresa na Xkey.` */
    contasAtivas.listar(req, res);
});

module.exports = router;
