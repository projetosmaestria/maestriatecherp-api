var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var relatorioProdutos = require('../../controllers/compra/relatorio_produtos');

/* Compras > Estoque > Relatórios > Relatório de produtos (009.05; desktop _Shared/RelProdutos.pas).
   Só leitura: a consulta em services/estoque/relatorio_produtos.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Produtos do cadastro com os campos do relatório do desktop (código, identificações, unidade base, estoque atual nos setores liberados que compõem o estoque, último fornecedor, grupo, marca, classificação fiscal...), subtotais por agrupamento e, se pedidas, as seções de cada produto. Filtros: <code>codigo_de</code>, <code>codigo_ate</code>, <code>grupo</code>, <code>subgrupo</code> (grupo:subgrupo), <code>marca</code>, <code>categoria</code>, <code>fornecedor</code> (último fornecedor), <code>ncm</code> (começa com), <code>setores</code>, <code>local</code>, <code>situacao</code> (ativos | inativos | todos; padrão ativos), <code>indexado</code>, <code>site</code>, <code>fotos</code>, <code>observacoes</code> (todos | sim | nao), <code>tipos</code> (0 a 11), <code>data</code> (cadastro | recadastro), <code>data_de</code>, <code>data_ate</code>, <code>lancamento=S</code> com <code>lancamento_de</code>/<code>lancamento_ate</code>, <code>promocao=S</code> (tabela padrão do usuário), <code>canal</code> e <code>nao_integrados=S</code>, <code>texto</code>, <code>ordem</code> (codigo | barras | referencia | descricao | local), <code>agrupar</code> (nenhum | grupo | marca | classificacao | categoria). Seções: <code>exibir_setores</code>, <code>exibir_composicao</code>, <code>exibir_servicos</code>, <code>exibir_associados</code>, <code>exibir_clientes=S</code> com <code>clientes_de</code>/<code>clientes_ate</code> e <code>exibir_fornecedores=S</code> com <code>fornecedores_de</code>/<code>fornecedores_ate</code>. <code>offset</code>, <code>limit</code> (-1 = todos, até 20.000 produtos; 3.000 com seções por produto). Custos só com 009.11. Exige 009.05.` */
    relatorioProdutos.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Campos do relatório, seções, listas (grupos, subgrupos, marcas, categorias, tipos), setores liberados, locais, canais de integração com produtos, ordens, agrupamentos, rótulos, casas decimais, limites e permissões. Exige 009.05.` */
    relatorioProdutos.opcoes(req, res);
});

module.exports = router;
