var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ocorrencia = require("../../controllers/compra/fornecedor_ocorrencia");

/* Compras > Ocorrências de fornecedor (etapa 2 da avaliação de fornecedores). Contrato em docs/avaliacao_fornecedores.md. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Ocorrências de fornecedor (1030.01). Filtros: <code>texto</code>, <code>tipo</code> (RECLAMACAO, ELOGIO, NAO_CONFORMIDADE, FRAUDE, AUDITORIA), <code>situacao</code> (A,E), <code>gravidade</code>, <code>fornecedor</code>, <code>data_inicio</code>, <code>data_fim</code>, <code>avancado</code> (JSON; 422 se inválido), <code>colunas</code>, <code>ordem</code>, <code>offset</code>, <code>limit</code> (-1 = exportação, exige 1030.05), <code>somente_total=1</code>.` */
    ocorrencia.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Catálogo do filtro avançado das ocorrências de fornecedor.` */
    ocorrencia.filtros(req, res);
});
router.get('/vinculos/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Pedidos de compra do <code>fornecedor</code> para ligar à ocorrência (1030.01; empresas liberadas ao usuário). <code>texto</code>, <code>offset</code>, <code>limit</code>.` */
    ocorrencia.pedidos(req, res);
});
router.get('/vinculos/notas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Notas de entrada do <code>fornecedor</code> (e do <code>pedido</code>, se informado) para ligar à ocorrência (1030.01). <code>texto</code>, <code>offset</code>, <code>limit</code>.` */
    ocorrencia.notas(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Uma ocorrência (1030.01).` */
    ocorrencia.show(req, res);
});
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Registra uma ocorrência (1030.02). 422 com a lista de problemas. Com a avaliação ligada, recalcula o fornecedor em segundo plano.` */
    ocorrencia.store(req, res);
});
router.put('/:id/encerrar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Encerra o plano de ação com o <code>resultado</code> (1030.06).` */
    ocorrencia.encerrar(req, res);
});
router.put('/:id/reabrir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Reabre uma ocorrência encerrada (1030.06).` */
    ocorrencia.reabrir(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera uma ocorrência aberta (1030.03); encerrada responde 409.` */
    ocorrencia.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui ocorrências (ids separados por vírgula; 1030.04). Tudo ou nada: com alguma encerrada, 409 e nenhuma é excluída.` */
    ocorrencia.destroy(req, res);
});

module.exports = router;
