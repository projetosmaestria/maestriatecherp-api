const express = require('express');
const router = express.Router();
const verificarjwt = require("../../middlewares/verificarjwt");
const { exigir } = require('../../middlewares/permissao_ppcp');
const ordensProducao = require("../../controllers/ppcp/ordens_producao");
const consulta = require("../../controllers/ppcp/ordens_producao_consulta");
const acoes = require("../../controllers/ppcp/ordens_producao_acoes");
const tagOp = require("../../controllers/ppcp/ordens_producao_tag");
const filtros = require("../../controllers/ppcp/ordens_producao_filtros");

// GET ordens de produção (lista simples usada por outras telas)
router.get('/', verificarjwt, (req, res) => {
    ordensProducao.index(req, res);
});

// Tela PPCP > Ordens de produção: listagem com filtros, filtro avançado e colunas escolhidas (424.01)
router.get('/lista', verificarjwt, exigir('424.01'), consulta.lista);
router.get('/filtros', verificarjwt, exigir('424.01'), filtros.catalogo);

// Tag RFID da OP (producoes.TAG): consulta pela tag lida e vínculo (a rota fixa vem antes de /:id)
router.get('/tag/:hex', verificarjwt, exigir('424.01'), tagOp.consultar);
router.put('/:id/tag', verificarjwt, exigir('424.03'), tagOp.vincular);

// Prévia, visualização e consultas do "Mais ações"
router.get('/:id/resumo', verificarjwt, exigir('424.01'), consulta.resumo);
router.get('/:id/operacoes', verificarjwt, exigir('424.01'), consulta.operacoes);
router.get('/:id/componentes', verificarjwt, exigir('424.01'), consulta.componentes);
router.get('/:id/apontamentos', verificarjwt, exigir('424.01'), consulta.apontamentos);
router.get('/:id/pedidos', verificarjwt, exigir('424.01'), consulta.pedidos);
router.get('/:id/ordem_servico', verificarjwt, exigir('424.01'), consulta.ordemServico);
router.get('/:id/encerramento', verificarjwt, exigir('424.06'), require('../../controllers/ppcp/ordens_producao_encerramento').previaHttp);
router.get('/:id/relatorio',verificarjwt, exigir('424.04'), acoes.relatorio);
router.get('/:id/etiquetas', verificarjwt, exigir('400.08'), acoes.etiquetasInfo);
router.post('/:id/etiquetas', verificarjwt, exigir('400.08'), acoes.etiquetasRegistrar);

// GET ordem de produção por ID
router.get('/:id', verificarjwt, (req, res) => {
    ordensProducao.read(req, res);
});

// POST encerrar ordem de produção (baixa de estoque dos componentes + situação = Encerrada)
router.post('/:id/encerrar', verificarjwt, exigir('424.06'), (req, res) => {
    ordensProducao.encerrar(req, res);
});

// POST estornar o encerramento (reabre a OP e desfaz o movimento de estoque do encerramento)
router.post('/:id/estornar', verificarjwt, exigir('424.07'), acoes.estornar);

// POST nova OP com o saldo que faltou produzir (depois do encerramento), como o desktop
router.post('/:id/saldo', verificarjwt, exigir('424.02'), acoes.criarSaldo);

// PUT ordem de produção
router.put('/:id', verificarjwt, exigir('424.03'), (req, res) => {
    ordensProducao.update(req, res);
});

// POST ordem de produção
router.post('/', verificarjwt, exigir('424.02'), (req, res) => {
    ordensProducao.create(req, res);
});

// DELETE ordens de produção sem uso (tudo ou nada; motivo obrigatório)
router.delete('/:id', verificarjwt, exigir('424.11'), acoes.excluir);

module.exports = router;
