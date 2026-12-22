var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var grades = require('../../controllers/mala_direta/grades');

/*
 * Mala direta de grades (SAX desktop: TForm_EtiqGrades; permissão 018). As etiquetas saem por POST /etiquetas/gerar
 * com a origem GRADE. As rotas fixas vêm antes da listagem.
 */

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Grades'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções da mala direta de grades: grupos com os subgrupos, marcas, as tabelas de preço da etiqueta (padrão do colaborador, consulta 1 e consulta 2) e os valores aceitos de origem, cópias, situação, indexado e ordem. Exige a permissão 018.01.` */
    grades.opcoes(req, res);
});

/* GET uma grade avulsa */
router.get('/linha', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Grades'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Monta uma linha avulsa da mala direta de grades, com os preços.<br><br><b>Exemplo</b>: <code>GET /mala_direta/grades/linha?grade=12&copias=5</code>. Exige a permissão 018.01.` */
    /* #swagger.parameters['grade'] = { in: 'query', type: 'string', description: 'Código da grade.' } */
    /* #swagger.parameters['quantidade'] = { in: 'query', type: 'number', description: 'Quantidade da linha (padrão 1).', example: '1' } */
    /* #swagger.parameters['copias'] = { in: 'query', type: 'integer', description: 'Cópias da linha (padrão 1, até 999).', example: '1' } */
    /* #swagger.parameters['dados_adicionais'] = { in: 'query', type: 'string', description: 'Dados adicionais da linha (até 200 caracteres).' } */
    grades.linha(req, res);
});

/* GET grades da mala direta */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Grades'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grades do cadastro que atendem aos filtros ou as grades de um orçamento, pedido ou faturamento (nota de saída), com o preço da tabela padrão e das tabelas de consulta (índice nas indexadas). Até 5.000 linhas (<code>truncado</code> avisa quando há mais). O <code>id</code>, as <code>copias</code>, a <code>quantidade</code> e o <code>documento</code> de cada linha vão em <code>registros</code> de POST /etiquetas/gerar (origem GRADE).<br><br><b>Exemplo</b>: <code>GET /mala_direta/grades?marca=3&situacao=S</code>. Exige a permissão 018.01.` */
    /* #swagger.parameters['origem'] = { in: 'query', type: 'string', description: 'CADASTRO, ORCAMENTO, PEDIDO ou FATURAMENTO.', example: 'CADASTRO' } */
    /* #swagger.parameters['documento'] = { in: 'query', type: 'string', description: 'Número do orçamento/pedido ou código do faturamento/lote de montagem (obrigatório fora do cadastro).' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição, da referência, do nº do fabricante ou do outro código; número também no código.' } */
    /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: 'Grupo.' } */
    /* #swagger.parameters['subgrupo'] = { in: 'query', type: 'integer', description: 'Subgrupo (exige o grupo).' } */
    /* #swagger.parameters['marca'] = { in: 'query', type: 'integer', description: 'Marca.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'TODOS, S (ativos) ou N (inativos).', example: 'TODOS' } */
    /* #swagger.parameters['indexado'] = { in: 'query', type: 'string', description: 'TODOS, S ou N.', example: 'TODOS' } */
    /* #swagger.parameters['copias'] = { in: 'query', type: 'string', description: 'FIXO ou, nos documentos, QUANTIDADE_ITEM (padrão no faturamento).', example: 'FIXO' } */
    /* #swagger.parameters['copias_fixo'] = { in: 'query', type: 'integer', description: 'Cópias por linha com FIXO (1 a 999).', example: '1' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'DESCRICAO ou CODIGO (cadastro).', example: 'DESCRICAO' } */
    grades.listar(req, res);
});

module.exports = router;
