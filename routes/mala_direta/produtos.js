var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var produtos = require('../../controllers/mala_direta/produtos');

/*
 * Mala direta de produtos (SAX desktop: TForm_EtiqProdutos; permissão 023). As etiquetas saem por POST /etiquetas/gerar
 * com a origem PRODUTO. As rotas fixas vêm antes da listagem.
 */

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Produtos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções da mala direta de produtos: grupos com os subgrupos, marcas, grades, setores liberados (e o padrão do colaborador), tabelas de preço do colaborador (e a padrão; outra exige a 017.36) e os valores aceitos de origem, cópias, situação, indexado e ordem. Exige a permissão 023.01.` */
    produtos.opcoes(req, res);
});

/* GET opções de um produto (linha avulsa) */
router.get('/produto/:id/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Produtos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Unidades, séries/lotes ativos (quando o produto controla) e referências de um produto, para acrescentar uma linha avulsa. Exige a permissão 023.01.` */
    /* #swagger.parameters['id'] = { in: 'path', type: 'string', description: 'Código do produto (codificado).' } */
    produtos.opcoesDoProduto(req, res);
});

/* GET uma linha avulsa */
router.get('/linha', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Produtos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Monta uma linha avulsa da mala direta (o painel de item do desktop): produto, unidade, tabela de preços, série/lote, referência, quantidade, cópias e dados adicionais, com o preço e o local no setor. Exige a permissão 023.01.<br><br>
        <b>Exemplo</b>: <code>GET /mala_direta/produtos/linha?produto=1043&unidade=CX&copias=5</code>` */
    /* #swagger.parameters['produto'] = { in: 'query', type: 'string', description: 'Código do produto (codificado).' } */
    /* #swagger.parameters['unidade'] = { in: 'query', type: 'string', description: 'Sigla da unidade (sem ela, a de fator 1).', example: 'UN' } */
    /* #swagger.parameters['tabela'] = { in: 'query', type: 'integer', description: 'Tabela de preços (sem ela, a padrão do colaborador; outra exige a 017.36).' } */
    /* #swagger.parameters['lote'] = { in: 'query', type: 'string', description: 'Série/lote do produto (código codificado de lotes_series).' } */
    /* #swagger.parameters['referencia'] = { in: 'query', type: 'integer', description: 'Referência do produto (cad_prod_referencia).' } */
    /* #swagger.parameters['quantidade'] = { in: 'query', type: 'number', description: 'Quantidade da linha (padrão 1).', example: 1 } */
    /* #swagger.parameters['copias'] = { in: 'query', type: 'integer', description: 'Cópias da linha (padrão 1, até 999).', example: 1 } */
    /* #swagger.parameters['dados_adicionais'] = { in: 'query', type: 'string', description: 'Dados adicionais da linha (até 200 caracteres).' } */
    /* #swagger.parameters['setor'] = { in: 'query', type: 'integer', description: 'Setor do local do produto (liberado; sem ele, o do colaborador).' } */
    produtos.linha(req, res);
});

/* GET produtos da mala direta */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Produtos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as linhas da mala direta: os produtos do cadastro que atendem aos filtros ou os itens de um orçamento, pedido, faturamento (nota de saída) ou lote de montagem, com preço (tabela escolhida ou a do item; índice nos indexados), local no setor e as cópias (número fixo, estoque atual, geral ou real no cadastro; quantidade do item ou número fixo nos documentos). Linhas com zero cópias ficam de fora (avisos). Até 5.000 linhas. O <code>id</code>, a <code>tabela</code>, a <code>unidade</code>, o <code>lote</code>, a <code>referencia_produto</code> e o <code>documento</code> de cada linha vão em <code>registros</code> de POST /etiquetas/gerar (origem PRODUTO). Exige a permissão 023.01.<br><br>
        <b>Exemplos</b>: <code>GET /mala_direta/produtos?grupo=3&situacao=S&copias=ESTOQUE_ATUAL</code> · <code>GET /mala_direta/produtos?origem=PEDIDO&documento=4471</code>` */
    /* #swagger.parameters['origem'] = { in: 'query', type: 'string', description: 'CADASTRO, ORCAMENTO, PEDIDO, FATURAMENTO ou LOTE_MONTAGEM.', example: 'CADASTRO' } */
    /* #swagger.parameters['documento'] = { in: 'query', type: 'string', description: 'Número do orçamento/pedido, código do faturamento ou do lote de montagem (obrigatório fora do cadastro).' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição, do código de barras, do nº original ou do outro código; número também no código.' } */
    /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: 'Grupo do produto.' } */
    /* #swagger.parameters['subgrupo'] = { in: 'query', type: 'integer', description: 'Subgrupo (exige o grupo).' } */
    /* #swagger.parameters['marca'] = { in: 'query', type: 'integer', description: 'Marca.' } */
    /* #swagger.parameters['grade'] = { in: 'query', type: 'integer', description: 'Grade.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'TODOS, S (ativos) ou N (inativos).', example: 'S' } */
    /* #swagger.parameters['indexado'] = { in: 'query', type: 'string', description: 'TODOS, S ou N.', example: 'TODOS' } */
    /* #swagger.parameters['setor'] = { in: 'query', type: 'integer', description: 'Setor do local e do estoque (liberado). Obrigatório para o estoque real.' } */
    /* #swagger.parameters['tabela'] = { in: 'query', type: 'integer', description: 'Tabela de preços do cadastro (sem ela, a padrão do colaborador; outra exige a 017.36).' } */
    /* #swagger.parameters['copias'] = { in: 'query', type: 'string', description: 'FIXO, ESTOQUE_ATUAL, ESTOQUE_GERAL ou ESTOQUE_REAL (cadastro); QUANTIDADE_ITEM ou FIXO (documentos).', example: 'FIXO' } */
    /* #swagger.parameters['copias_fixo'] = { in: 'query', type: 'integer', description: 'Cópias por linha com FIXO (1 a 999).', example: 1 } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'DESCRICAO, CODIGO ou LOCAL (cadastro; os documentos seguem a ordem dos itens).', example: 'DESCRICAO' } */
    produtos.listar(req, res);
});

module.exports = router;
