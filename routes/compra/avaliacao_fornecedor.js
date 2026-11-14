var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var avaliacao = require("../../controllers/compra/avaliacao_fornecedor");

/* Compras > Avaliação de fornecedores (IQF). Contrato em docs/avaliacao_fornecedores.md. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Painel da avaliação de fornecedores (1029.01): IQF, classe e indicadores de cada fornecedor no <code>periodo</code> (AAAA-MM, padrão o mês corrente) e <code>categoria</code> (0 = geral). Filtros: <code>texto</code>, <code>classe</code> (A,B,C,D,O = em observação), <code>avancado</code> (JSON; 422 se inválido), <code>colunas</code>, <code>ordem</code>, <code>offset</code>, <code>limit</code> (-1 = exportação, exige 1029.02), <code>somente_total=1</code>. Com a avaliação desligada responde <code>ativa: false</code>.` */
    avaliacao.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Catálogo do filtro avançado da avaliação de fornecedores.` */
    avaliacao.filtros(req, res);
});
router.get('/situacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Se a avaliação está ligada, início, janela, mínimo, categorias, classes, períodos já calculados e permissões do usuário (1029.01).` */
    avaliacao.situacao(req, res);
});
router.post('/recalcular', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Coleta os recebimentos desde o início e recalcula todos os meses em segundo plano; avisa no sino ao terminar (1029.03). 202; 409 com a avaliação desligada.` */
    avaliacao.recalcular(req, res);
});
router.get('/pedido/:pedido/notas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Notas manuais de 1 a 5 do pedido de compra (A = atendimento, C = conformidade da entrega), se são obrigatórias e se o usuário pode dar cada uma (028.01 / 028.09 ou 1029.01).` */
    avaliacao.notasPedido(req, res);
});
router.put('/pedido/:pedido/notas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava (ou troca) a nota do usuário: <code>{ tipo: A|C, nota: 1..5, observacao }</code>. 409 com a avaliação desligada ou orçamento não finalizado; 422 nota inválida (1 e 2 pedem comentário quando a nota é obrigatória).` */
    avaliacao.gravarNotaPedido(req, res);
});
router.put('/pedido/:pedido/justificativa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Justifica o atraso do recebimento como causado pela empresa (não penaliza o fornecedor) ou retira a justificativa: <code>{ atraso_empresa: S|N, justificativa }</code> (1029.04). Recalcula o fornecedor em segundo plano.` */
    avaliacao.justificarAtraso(req, res);
});
router.get('/:fornecedor/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia do fornecedor (1029.01): geral e categorias do <code>periodo</code> com o <code>detalhe</code> de como foi calculado (critérios, pesos efetivos, contribuição, indicadores, penalidades, eliminatório), evolução dos últimos 12 meses e últimos recebimentos.` */
    avaliacao.resumo(req, res);
});
router.get('/:fornecedor/recebimentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Recebimentos avaliados do fornecedor (até 500, mais recentes primeiro) (1029.01).` */
    avaliacao.recebimentos(req, res);
});

module.exports = router;
