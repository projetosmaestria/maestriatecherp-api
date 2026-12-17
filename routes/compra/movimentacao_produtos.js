var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var movimentacao = require('../../controllers/compra/movimentacao_produtos');

/* Compras e Estoque > Estoque > Movimentação de produtos (059.01; desktop VENDAS/RELMOVIMENTACAO.pas).
   Só leitura: consultas em services/estoque/movimentacao_produtos.js. */

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções da tela: empresas e setores liberados, movimentos, transações ativas e séries, grupos, subgrupos, marcas, categorias, agrupamentos, ordens, unidades, situações, custos, situações do lote, como o parâmetro nomeia o controle de lote/série, padrões, casas decimais, se o usuário vê custos (009.11) e os limites. Exige 059.01.` */
    movimentacao.opcoes(req, res);
});

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Movimentação de produtos, como o relatório do desktop. <code>agrupar=nenhum</code>: lista de movimentos paginada por movimento. <code>agrupar=analitico</code> (padrão): por produto, com o saldo anterior (estoque atual dos setores menos os movimentos de estoque desde a data inicial), cada movimento com documento, cliente/fornecedor, responsável e saldo acumulado, e os totais com o estoque atual. <code>agrupar=sintetico</code>: uma linha por produto com entradas e saídas. Custo (médio ou último, gravado no movimento) só com 009.11. Quantidades na unidade escolhida (padrão de saída, de entrada ou base). <code>lotes=S</code> traz os lotes/séries de cada movimento. 422 sem o período, com filtro inválido, período acima de 2 anos ou exportando mais de 20.000 movimentos (sintético: 20.000 produtos); 403 com setor não liberado. Exige 059.01.` */
    /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'nenhum, analitico (padrão) ou sintetico' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', required: true, description: 'Data do movimento a partir de (AAAA-MM-DD)' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', required: true, description: 'Data do movimento até (AAAA-MM-DD)' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (vazio = todas as liberadas)' } */
    /* #swagger.parameters['setor'] = { in: 'query', type: 'integer', description: 'Setor (vazio = todos os setores liberados da empresa)' } */
    /* #swagger.parameters['produto'] = { in: 'query', type: 'string', description: 'Produto' } */
    /* #swagger.parameters['lote'] = { in: 'query', type: 'string', description: 'Número do lote ou da série' } */
    /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: 'Grupo do produto' } */
    /* #swagger.parameters['subgrupo'] = { in: 'query', type: 'string', description: 'Subgrupo (grupo:subgrupo ou o código, com o grupo)' } */
    /* #swagger.parameters['marca'] = { in: 'query', type: 'integer', description: 'Marca do produto' } */
    /* #swagger.parameters['categoria'] = { in: 'query', type: 'integer', description: 'Categoria do produto' } */
    /* #swagger.parameters['fornecedor'] = { in: 'query', type: 'string', description: 'Produtos do fornecedor (relação do cadastro ou último fornecedor)' } */
    /* #swagger.parameters['movimento'] = { in: 'query', type: 'string', description: 'faturamento, acerto, balanco, inventario, expedicao, producao_acabado, producao_utilizado, producao_perdido, producao_substituido, producao_substituto, requisicao, correcao, transferencia, ajuste_empenho ou origem; vazio = todos' } */
    /* #swagger.parameters['ent_sai'] = { in: 'query', type: 'string', description: 'E = entradas, S = saídas; vazio = ambas' } */
    /* #swagger.parameters['estoque'] = { in: 'query', type: 'string', description: 'movimentou (padrão), nao_movimentou ou ambos' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'normal (padrão), cancelada ou todas' } */
    /* #swagger.parameters['transacao'] = { in: 'query', type: 'string', description: 'Transação da nota (filial:código), só com faturamento' } */
    /* #swagger.parameters['serie'] = { in: 'query', type: 'integer', description: 'Série da nota, só com faturamento' } */
    /* #swagger.parameters['unidade'] = { in: 'query', type: 'string', description: 'saida (padrão), entrada ou base' } */
    /* #swagger.parameters['custo'] = { in: 'query', type: 'string', description: 'medio (padrão) ou ultimo' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'descricao (padrão) ou codigo' } */
    /* #swagger.parameters['somente_lote'] = { in: 'query', type: 'string', description: 'S = só produtos que controlam lote/série' } */
    /* #swagger.parameters['lotes'] = { in: 'query', type: 'string', description: 'S = traz os lotes/séries de cada movimento' } */
    /* #swagger.parameters['situacao_lote'] = { in: 'query', type: 'string', description: 'Com lotes=S: ativo (padrão), inativo ou todos' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página (movimentos sem agrupar; produtos nos outros)' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Tamanho da página (até 200; -1 = todos, para exportar)' } */
    movimentacao.index(req, res);
});

module.exports = router;
