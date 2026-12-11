var express = require('express');
var router = express.Router();
var publico = require("../../controllers/vendas/orcamento_publico");

/* Link online do orçamento/pedido para o cliente, SEM login (fora do verificarjwt). Só atende o front do SAX Web, com a
   chave compartilhada x-chave-front (LINK_PUBLICO_CHAVE_FRONT); limites por IP e por link. Todas as rotas são POST com
   o token do link no corpo JSON. Ver controllers/vendas/orcamento_publico.js. */

router.use(publico.chaveFront, publico.limitePorIp);

router.post('/conferir', (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.description = `Orçamento online (sem login, só para o front com <code>x-chave-front</code>): 204 se o link <code>{ token }</code> vale, 404 genérico se não. Não registra acesso.` */
    publico.conferir(req, res);
});
router.post('/abrir', (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.description = `Orçamento online: empresa, documento (número, emissão, validade, pagamento, frete, observações), cliente (nome e cidade), itens e serviços com preço, totais, parcelas e o contato do vendedor. Sem custo, margem, comissão nem dado fiscal interno. Registra o acesso e, no primeiro, avisa no sino o vendedor; 404 genérico para link inválido, encerrado ou vencido.` */
    publico.abrir(req, res);
});
router.post('/documento', (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.description = `Orçamento online: o documento pronto (HTML do modelo de documento padrão do orçamento ou do pedido, para o front gerar o PDF). 404 com <code>sem_modelo</code> sem modelo. Registra o download.` */
    publico.documento(req, res);
});

module.exports = router;
