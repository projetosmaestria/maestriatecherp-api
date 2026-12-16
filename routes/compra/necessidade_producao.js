var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var necessidade = require('../../controllers/compra/necessidade_producao');

/* Compras > Necessidade para produção (módulo PPCP + 060.01; cotação com 029.02; custos com 009.11; desktop
   _Shared/u_necessidadecompra.pas). Cálculo em services/compras/necessidade_producao.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Explode a engenharia (com_prod, com a perda) dos produtos a produzir, nível a nível, somando o que cada componente precisa em todos os pais, e devolve os subprodutos a produzir e as matérias-primas a comprar. Com <code>descontar=S</code> (padrão) o estoque real positivo do setor é descontado uma vez de cada componente. Parâmetros: <code>setor</code> (liberado ao usuário), <code>produtos</code> (codigo:quantidade separados por vírgula, na unidade base, até 100), <code>descontar=S|N</code>. Custos só com 009.11. Exige o módulo PPCP e a 060.01.` */
    necessidade.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Setores liberados ao usuário, casas decimais, se vê custos (009.11) e se pode gerar cotação (029.02). Exige o módulo PPCP e a 060.01.` */
    necessidade.opcoes(req, res);
});
router.get('/fornecedores', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Fornecedores ativos sugeridos para os produtos (<code>produtos=1,2</code>), pelos vínculos de fornecedor do produto. Exige o módulo PPCP e a 060.01.` */
    necessidade.fornecedores(req, res);
});
router.post('/cotacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Cotação de compra em aberto com as matérias-primas marcadas: <code>{ setor, prazo_resposta, mensagem_fornecedor, observacoes, fornecedores: [codigo], itens: [{ produto, quantidade }] }</code>. A quantidade vem na unidade base e vai para a cotação no padrão de entrada (arredondada para cima); a empresa é a do setor. Grava pelo POST /cotacoes_compra. Exige o módulo PPCP, a 060.01 e a 029.02.` */
    necessidade.cotacao(req, res);
});

module.exports = router;
