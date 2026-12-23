var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var { exigir } = require('../../middlewares/permissao_ppcp');
var prod_engenharia = require("../../controllers/auxiliares/prod_engenharia");
var import_estrutura = require("../../controllers/auxiliares/import_estrutura");
var ordem_producao = require("../../controllers/auxiliares/ordem_producao");

/* GET prod_engenharia */
router.get('/', verificarjwt, (req, res) => {
    prod_engenharia.index(req, res);
});

/* GET importacoes de estrutura */
router.get('/importacoes', verificarjwt, (req, res) => {
    import_estrutura.getImportacoes(req, res);
});

/* GET arvore de engenharia */
router.get('/arvore/:id', verificarjwt, (req, res) => {
    import_estrutura.getArvore(req, res);
});

/* GET etapas de outro roteiro do produto ou do grupo do produto ("Trocar roteiro" do Gerador de OPs) */
router.get('/roteiro/:roteiroId/etapas', verificarjwt, (req, res) => {
    import_estrutura.etapasRoteiro(req, res);
});

/* GET lista de células de trabalho (celula_trab) */
router.get('/celulas', verificarjwt, (req, res) => {
    ordem_producao.listarCelulas(req, res);
});

/* GET lista de maquinas */
router.get('/maquinas', verificarjwt, (req, res) => {
    ordem_producao.listarMaquinas(req, res);
});

/* GET lista de recursos */
router.get('/recursos', verificarjwt, (req, res) => {
    ordem_producao.listarRecursos(req, res);
});

/* POST troca a célula de uma etapa do roteiro (itemoperacao): altera o roteiro, então pede Alterar roteiro (1007.03),
   com a validação e o log do cadastro de roteiros. O Gerador de OPs não usa mais: a célula escolhida vale só para a OP. */
router.post('/celula_item', verificarjwt, exigir('1007.03'), (req, res) => {
    require('../../controllers/ppcp/roteiro').trocarCelulaEtapa(req, res);
});

/* GET prod_engenharia */
router.get('/:id', verificarjwt, (req, res) => {
    prod_engenharia.read(req, res);
});

/* PUT prod_engenharia */
router.put('/:id', verificarjwt, exigir('009.03'), (req, res) => {
    prod_engenharia.update(req, res);
});

/* POST prod_engenharia */
router.post('/', verificarjwt, exigir('009.03'), (req, res) => {
    prod_engenharia.create(req, res);
});

/* POST análise da planilha: o que a importação vai criar e substituir, sem gravar */
router.post('/importar/analisar', verificarjwt, exigir('424.02'), (req, res) => {
    import_estrutura.analisar(req, res);
});

/* POST importar: 009.02 para criar produtos e 009.03 para mudar os que já existem são conferidas pelo plano */
router.post('/importar', verificarjwt, exigir('424.02'), (req, res) => {
    import_estrutura.importar(req, res);
});

/* POST gerar_op */
router.post('/gerar_op', verificarjwt, exigir('424.02'), (req, res) => {
    ordem_producao.gerarOrdemProducao(req, res);
});


/* DELETE prod_engenharia */
router.delete('/:id', verificarjwt, exigir('009.03'), async (req, res) => {
    prod_engenharia.delete(req, res);
});


module.exports = router;
