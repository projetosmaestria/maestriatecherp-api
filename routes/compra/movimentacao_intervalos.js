var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var intervalos = require('../../controllers/compra/movimentacao_intervalos');

/* Compras e Estoque > Estoque > Movimentação por intervalo (030.01; desktop VENDAS/CurvaABC.pas).
   Só leitura: consultas em services/estoque/movimentacao_intervalos.js. */

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções da tela: empresas liberadas, transações ativas, grupos, subgrupos, marcas, categorias, identificações do produto, unidades, os intervalos padrão (o mês atual e os três anteriores), casas decimais e limites. Exige 030.01.` */
    intervalos.opcoes(req, res);
});

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Movimentação de produtos por intervalo, como o relatório do desktop: entradas e saídas de faturamento (que mexeram no estoque, sem canceladas) de cada produto em cada intervalo, os totais, o saldo (entradas − saídas) e o estoque atual dos setores que compõem o estoque atual. Paginado por produto; <code>totais_base</code> traz os totais do filtro inteiro na unidade base. 422 com intervalos inválidos (até 6, em ordem e sem sobreposição) ou exportando mais de 20.000 produtos; 403 com empresa ou transação não liberada. Exige 030.01.` */
    /* #swagger.parameters['intervalos'] = { in: 'query', type: 'string', required: true, description: 'inicio:fim separados por vírgula (AAAA-MM-DD:AAAA-MM-DD), até 6' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (vazio = todas as liberadas)' } */
    /* #swagger.parameters['transacoes'] = { in: 'query', type: 'string', description: 'Transações da nota (filial:código separados por vírgula); vazio = todas' } */
    /* #swagger.parameters['produto'] = { in: 'query', type: 'string', description: 'Produto' } */
    /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: 'Grupo do produto' } */
    /* #swagger.parameters['subgrupo'] = { in: 'query', type: 'string', description: 'Subgrupo (grupo:subgrupo ou o código, com o grupo)' } */
    /* #swagger.parameters['marca'] = { in: 'query', type: 'integer', description: 'Marca do produto' } */
    /* #swagger.parameters['categoria'] = { in: 'query', type: 'integer', description: 'Categoria do produto' } */
    /* #swagger.parameters['fornecedor'] = { in: 'query', type: 'string', description: 'Produtos do fornecedor (relação do cadastro ou último fornecedor)' } */
    /* #swagger.parameters['identificacao'] = { in: 'query', type: 'string', description: 'descricao (padrão), codigo, codigo_barras ou referencia: primeira coluna e ordem' } */
    /* #swagger.parameters['unidade'] = { in: 'query', type: 'string', description: 'base (padrão), saida ou entrada' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página (produtos)' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Tamanho da página (até 200; -1 = todos, para exportar)' } */
    intervalos.index(req, res);
});

module.exports = router;
