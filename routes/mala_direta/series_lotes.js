var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var series_lotes = require('../../controllers/mala_direta/series_lotes');

/*
 * Mala direta de séries/lotes (SAX desktop: TForm_EtiqSeriesLotes; permissão 349). As etiquetas saem por POST /etiquetas/gerar
 * com a origem SERIE_LOTE. As rotas fixas vêm antes da listagem.
 */

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Séries/lotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções da mala direta de séries/lotes: grupos com os subgrupos, marcas, setores liberados (e o do colaborador) e os valores aceitos de origem, cópias, situação, indexado e ordem. Exige a permissão 349.01.` */
    series_lotes.opcoes(req, res);
});

/* GET séries/lotes de um produto (linha avulsa) */
router.get('/produto/:id/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Séries/lotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Séries/lotes ativos de um produto que controla série/lote, para acrescentar uma linha avulsa. Exige a permissão 349.01.` */
    /* #swagger.parameters['id'] = { in: 'path', type: 'string', description: 'Código do produto (codificado).' } */
    series_lotes.opcoesDoProduto(req, res);
});

/* GET uma série/lote avulsa */
router.get('/linha', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Séries/lotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Monta uma linha avulsa da mala direta de séries/lotes, com o produto, o preço e o local no setor.<br><br><b>Exemplo</b>: <code>GET /mala_direta/series_lotes/linha?lote=88&copias=5</code>. Exige a permissão 349.01.` */
    /* #swagger.parameters['lote'] = { in: 'query', type: 'string', description: 'Série/lote (código codificado de lotes_series).' } */
    /* #swagger.parameters['quantidade'] = { in: 'query', type: 'number', description: 'Quantidade da linha (padrão 1).', example: '1' } */
    /* #swagger.parameters['copias'] = { in: 'query', type: 'integer', description: 'Cópias da linha (padrão 1, até 999).', example: '1' } */
    /* #swagger.parameters['dados_adicionais'] = { in: 'query', type: 'string', description: 'Dados adicionais da linha (até 200 caracteres).' } */
    /* #swagger.parameters['setor'] = { in: 'query', type: 'integer', description: 'Setor do local do produto (liberado; sem ele, o do colaborador).' } */
    series_lotes.linha(req, res);
});

/* GET séries/lotes da mala direta */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Séries/lotes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Séries/lotes do cadastro que atendem aos filtros (do produto) ou os dos itens de um orçamento, pedido, faturamento (nota de saída) ou lote de montagem, com o preço, o fornecedor, a fabricação, a validade e o local no setor. Até 5.000 linhas (<code>truncado</code> avisa quando há mais). O <code>id</code>, as <code>copias</code>, a <code>quantidade</code> e o <code>documento</code> de cada linha vão em <code>registros</code> de POST /etiquetas/gerar (origem SERIE_LOTE).<br><br><b>Exemplo</b>: <code>GET /mala_direta/series_lotes?origem=PEDIDO&documento=4471</code>. Exige a permissão 349.01.` */
    /* #swagger.parameters['origem'] = { in: 'query', type: 'string', description: 'CADASTRO, ORCAMENTO, PEDIDO, FATURAMENTO ou LOTE_MONTAGEM.', example: 'CADASTRO' } */
    /* #swagger.parameters['documento'] = { in: 'query', type: 'string', description: 'Número do orçamento/pedido ou código do faturamento/lote de montagem (obrigatório fora do cadastro).' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras do produto, do lote ou da série; número também no código do produto.' } */
    /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: 'Grupo.' } */
    /* #swagger.parameters['subgrupo'] = { in: 'query', type: 'integer', description: 'Subgrupo (exige o grupo).' } */
    /* #swagger.parameters['marca'] = { in: 'query', type: 'integer', description: 'Marca.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'TODOS, S (ativos) ou N (inativos).', example: 'TODOS' } */
    /* #swagger.parameters['indexado'] = { in: 'query', type: 'string', description: 'TODOS, S ou N.', example: 'TODOS' } */
    /* #swagger.parameters['setor'] = { in: 'query', type: 'integer', description: 'Setor do local do produto (liberado; sem ele, o do colaborador).' } */
    /* #swagger.parameters['copias'] = { in: 'query', type: 'string', description: 'FIXO ou, nos documentos, QUANTIDADE_ITEM (padrão no faturamento).', example: 'FIXO' } */
    /* #swagger.parameters['copias_fixo'] = { in: 'query', type: 'integer', description: 'Cópias por linha com FIXO (1 a 999).', example: '1' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'DESCRICAO, CODIGO ou VALIDADE (cadastro).', example: 'DESCRICAO' } */
    series_lotes.listar(req, res);
});

module.exports = router;
