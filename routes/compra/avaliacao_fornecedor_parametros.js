var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var parametros = require("../../controllers/compra/avaliacao_fornecedor_parametros");

/* Compras > Parametrização da avaliação de fornecedores (1031). */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Categorias (pesos, grupos de produto e serviço, documentos obrigatórios, aceita fornecedor não homologado), faixas por indicador, penalidades, classes, documentos da homologação, grupos disponíveis e os parâmetros do sistema da avaliação (só leitura) (1031.01).` */
    parametros.show(req, res);
});
router.put('/categorias', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava a lista completa das categorias: <code>{ categorias: [{ id, nome, pesos: { qualidade, prazo, preco, atendimento, conformidade }, permite_sem_homologacao, padrao, ativo, ordem, grupos_produto, grupos_servico, documentos }] }</code>. Soma dos pesos = 100, nome único, uma categoria padrão, grupo em uma categoria só (422). Categoria com recebimentos não é excluída (409). 1031.02.` */
    parametros.gravarCategorias(req, res);
});
router.put('/faixas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava as faixas: <code>{ faixas: { otd, otif, aceitacao, divergencia: [{ limite, nota }], preco: [{ limite (até % da referência), nota }], classe: [{ rotulo: A..D, limite }], penalidade: [{ rotulo: AVARIA|RECLAMACAO|LEVE|MEDIA|GRAVE, limite (pontos) }] } }</code> (422 com os problemas). 1031.02.` */
    parametros.gravarFaixas(req, res);
});
router.put('/documentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava os documentos da homologação: <code>{ documentos: [{ id, nome, exige_validade, dias_aviso, ativo, ordem }] }</code>. Documento entregue por fornecedor não é excluído (409). 1031.02.` */
    parametros.gravarDocumentos(req, res);
});

module.exports = router;
