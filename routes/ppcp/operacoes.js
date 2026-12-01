var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var { exigir } = require('../../middlewares/permissao_ppcp');
var operacoes = require("../../controllers/ppcp/operacoes");

/* GET operacoes */
router.get('/', verificarjwt, (req, res) => {
    operacoes.index(req, res);
});

/* GET painel de operacoes */
router.get('/painel', verificarjwt, (req, res) => {
    operacoes.painel(req, res);
});

/* PPCP > Operações/Apontamentos (controllers/ppcp/operacoes_apontamento.js): listagem, filtro avançado, prévia e
   "Alterar recurso" / "Alterar célula" da operação (:id = operacao_producao.ID) */
var operacoesApontamento = require("../../controllers/ppcp/operacoes_apontamento");
router.get('/painel/lista', verificarjwt, (req, res) => operacoesApontamento.lista(req, res));
router.get('/painel/filtros', verificarjwt, (req, res) => operacoesApontamento.filtros(req, res));
router.get('/painel/:id/resumo', verificarjwt, (req, res) => operacoesApontamento.resumo(req, res));
router.post('/painel/:id/recurso', verificarjwt, exigir('400.06'), (req, res) => operacoesApontamento.alterarRecurso(req, res));
router.post('/painel/:id/celula', verificarjwt, exigir('400.07'), (req, res) => operacoesApontamento.alterarCelula(req, res));
/* Relatórios do desktop (u_relOperacoes): operacoes | producao_final | externa_pendente | externa_pagamentos (400.03) */
var operacoesRelatorios = require("../../controllers/ppcp/operacoes_relatorios");
router.get('/relatorio/:tipo', verificarjwt, exigir('400.03'), (req, res) => operacoesRelatorios.relatorio(req, res));

/* POST apontamento em lote */
router.post('/apontamento_lote', verificarjwt, exigir('400.10'), (req, res) => {
    operacoes.apontamentoLote(req, res);
});

/* GET produtos substitutos do mesmo grupo */
router.get('/produtos-substitutos', verificarjwt, (req, res) => {
    operacoes.produtosSubstitutos(req, res);
});

/* POST substituir componente da ordem de producao (servico do ajuste de empenho; 1038.03 Incluir/trocar/excluir componente) */
router.post('/substituir-produto', verificarjwt, exigir('1038.03'), (req, res) => {
    operacoes.substituirProduto(req, res);
});

/* POST gerar solicitacao de transferencia para a OP */
router.post('/solicitar-transferencia', verificarjwt, exigir('424.05'), (req, res) => {
    operacoes.solicitarTransferencia(req, res);
});

/* POST consulta de estoques de produtos por setor */
router.post('/estoque-setor', verificarjwt, (req, res) => {
    operacoes.estoqueProdutosSetor(req, res);
});

/* GET engenharia do produto com estoques por setor */
router.get('/engenharia/:id', verificarjwt, (req, res) => {
    operacoes.engenhariaProduto(req, res);
});

/* Cadastro de roteiros de produção (antes de /:id): filtro avançado, buscas do formulário, número sugerido, prévia e OPs */
router.get('/filtros', verificarjwt, (req, res) => operacoes.filtros(req, res));
router.get('/buscas/:tipo', verificarjwt, (req, res) => operacoes.buscasRoteiro(req, res));
router.get('/proximo', verificarjwt, (req, res) => operacoes.proximoRoteiro(req, res));
router.get('/:id/resumo', verificarjwt, (req, res) => operacoes.resumo(req, res));
router.get('/:id/ordens', verificarjwt, (req, res) => operacoes.ordensDoRoteiro(req, res));
router.get('/:id/produtos', verificarjwt, (req, res) => operacoes.produtosDoRoteiro(req, res));
router.get('/:id/exclusao', verificarjwt, (req, res) => operacoes.previaExclusao(req, res));
router.post('/:id/padrao', verificarjwt, exigir('1007.03'), (req, res) => operacoes.marcarPadrao(req, res));

/* GET operacoes por ID */
router.get('/:id', verificarjwt, (req, res) => {
    operacoes.read(req, res);
});

/* PUT operacoes */
router.put('/:id', verificarjwt, exigir('1007.03'), (req, res) => {
    operacoes.update(req, res);
});

/* POST operacoes */
router.post('/', verificarjwt, exigir('1007.02'), (req, res) => {
    operacoes.create(req, res);
});

/* DELETE operacoes */
router.delete('/:id', verificarjwt, exigir('1007.04'), (req, res) => {
    operacoes.delete(req, res);
});

module.exports = router;
