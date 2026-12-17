var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var extrato = require('../../controllers/compra/extrato_produtos');

/* Compras e Estoque > Estoque > Extrato de produtos (059.01; desktop _Shared/forms_relatorio/u_relExtratoProdutos.pas).
   Só leitura: consultas em services/estoque/extrato_produtos.js. */

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções da tela: empresas e setores liberados, tipos de movimento, transações ativas e séries, grupos, subgrupos, marcas, modos, unidades, situações, padrões, casas decimais, se o usuário vê custos (009.11) e o fornecedor das entradas (474.01) e os limites. Exige 059.01.` */
    extrato.opcoes(req, res);
});

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Extrato de produtos, como o relatório do desktop, paginado por setor e produto. <code>modo=extrato</code>: saldo anterior (estoque atual do setor menos os movimentos de estoque desde a data inicial), cada movimento do período com o documento, o saldo acumulado e os valores (custo da entrada só com 009.11; valor de venda da saída de faturamento), os totais do produto, o estoque atual e, com <code>pedidos=S</code>, os pedidos de venda a entregar. <code>modo=mapa</code>: uma linha por setor e produto com estoque anterior, entradas, saídas, saldo, estoque atual, custo médio das compras e último custo (009.11), última entrada, preço médio de venda e preço da tabela padrão. Quantidades e valores na unidade escolhida (padrão de entrada, de saída ou base). <code>financeiro_real=S</code> usa no faturamento o valor médio das notas do mesmo pedido que geraram financeiro. 422 sem o período, com filtro inválido ou exportando mais de 20.000 movimentos (mapa: 20.000 linhas); 403 com setor não liberado ou filtrando fornecedor sem a 474.01. Exige 059.01.` */
    /* #swagger.parameters['modo'] = { in: 'query', type: 'string', description: 'extrato (padrão) ou mapa' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', required: true, description: 'Data do movimento a partir de (AAAA-MM-DD)' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', required: true, description: 'Data do movimento até (AAAA-MM-DD)' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (vazio = todas as liberadas)' } */
    /* #swagger.parameters['setor'] = { in: 'query', type: 'integer', description: 'Setor (vazio = todos os setores liberados da empresa)' } */
    /* #swagger.parameters['unidade'] = { in: 'query', type: 'string', description: 'entrada (padrão), saida ou base' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'Tipo do movimento (F = faturamento, A = acerto, B = balanço, T = transferência...); vazio = todos' } */
    /* #swagger.parameters['ent_sai'] = { in: 'query', type: 'string', description: 'E = entradas, S = saídas; vazio = ambas' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'normal (padrão), cancelada ou todas' } */
    /* #swagger.parameters['estoque'] = { in: 'query', type: 'string', description: 'movimentou (padrão), nao_movimentou ou ambos' } */
    /* #swagger.parameters['custo'] = { in: 'query', type: 'string', description: 'Custo das entradas: medio (padrão) ou ultimo' } */
    /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'nenhum (padrão), grupo ou subgrupo' } */
    /* #swagger.parameters['transacao'] = { in: 'query', type: 'string', description: 'Transação da nota (filial:código)' } */
    /* #swagger.parameters['serie'] = { in: 'query', type: 'integer', description: 'Série da nota' } */
    /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Vendedor da nota' } */
    /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Cliente da nota' } */
    /* #swagger.parameters['fornecedor'] = { in: 'query', type: 'string', description: 'Fornecedor da nota (474.01)' } */
    /* #swagger.parameters['produto'] = { in: 'query', type: 'string', description: 'Produto' } */
    /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: 'Grupo do produto' } */
    /* #swagger.parameters['subgrupo'] = { in: 'query', type: 'string', description: 'Subgrupo (grupo:subgrupo ou o código, com o grupo)' } */
    /* #swagger.parameters['marca'] = { in: 'query', type: 'integer', description: 'Marca do produto' } */
    /* #swagger.parameters['cfop'] = { in: 'query', type: 'string', description: 'CFOP do movimento (5.102 ou 5102)' } */
    /* #swagger.parameters['pedidos'] = { in: 'query', type: 'string', description: 'S = traz os pedidos de venda a entregar (extrato)' } */
    /* #swagger.parameters['financeiro_real'] = { in: 'query', type: 'string', description: 'S = valor do faturamento pelas notas do pedido que geraram financeiro' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página (blocos de setor e produto)' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Tamanho da página (até 200; -1 = todos, para exportar)' } */
    extrato.index(req, res);
});

module.exports = router;
