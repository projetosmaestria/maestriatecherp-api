var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var necessidade = require('../../controllers/compra/necessidade_compra');
var acoes = require('../../controllers/compra/necessidade_compra_acoes');

/* Compras > Necessidade de compra (060). A conta fica em services/compras/necessidade_compra.js; a listagem e a prévia em
   controllers/compra/necessidade_compra.js; as ações em lote (solicitações, cotação, orçamentos e transferência) em
   controllers/compra/necessidade_compra_acoes.js, cada uma com a permissão da tela de destino. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Necessidade de compra calculada por produto: estoque alvo − disponível projetado = falta, arredondada na unidade de compra. Filtros: <code>texto</code>, <code>setores</code> (1,2; padrão: os do estoque atual marcados para a necessidade), <code>fornecedor</code> + <code>modo_fornecedor</code> (ultimo | produto), <code>grupo</code>, <code>marca</code>, <code>tipo</code>, <code>situacao</code> (falta | abaixo_minimo | todos), <code>meses</code> (1–12), <code>dias</code>, <code>seguranca</code> (%), <code>acertos</code> (S), <code>unidade</code> (compra | base), <code>avancado</code>, <code>colunas</code>, <code>ordem</code>, <code>offset</code>, <code>limit</code> (-1 = todos), <code>somente_total=1</code>. Cache de 60 s por usuário e filtros. Exige 060.01.` */
    necessidade.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => necessidade.opcoes(req, res));
router.get('/filtros', verificarjwt, (req, res) => necessidade.filtros(req, res));
router.post('/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Documentos em andamento dos <code>{ produtos }</code> (solicitações aguardando, cotações em aberto e pedidos a receber), para o aviso antes das ações em lote. Exige 060.01.` */
    acoes.conferir(req, res);
});
router.get('/sugestao_fornecedores', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Fornecedores dos <code>produtos</code> (1,2,3) para a cotação: os do cadastro do produto, com quantos produtos cada um atende e a data da última compra. Exige 060.01.` */
    acoes.sugestaoFornecedores(req, res);
});
router.post('/solicitacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Gera uma solicitação de compra aguardando por item: <code>{ filial, data_expec_receb, justificativa_urgencia, observacao, itens: [{ produto, quantidade (unidade de compra) }] }</code>. Sem data esperada, cada produto fica com a prevista dele (dias para compra); data anterior à prevista de algum produto exige a justificativa (422). Exige 060.01 e 343.02.` */
    acoes.solicitacoes(req, res);
});
router.post('/cotacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Cria uma cotação em aberto: <code>{ filial, setor, comprador, prazo_resposta, observacoes, fornecedores: [códigos], itens: [{ produto, quantidade }] }</code>. Exige 060.01 e 029.02.` */
    acoes.cotacao(req, res);
});
router.post('/orcamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Gera um orçamento de compra em aberto por fornecedor, com o unitário zerado: <code>{ filial, setor, comprador, grupos: [{ fornecedor, itens: [{ produto, quantidade }] }] }</code>. Tudo ou nada. Exige 060.01 e 027.02.` */
    acoes.orcamentos(req, res);
});
router.get('/transferencia/proposta', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Proposta de transferência: para os <code>produtos</code>, a falta no <code>destino</code> e a sobra na <code>origem</code> (disponível acima do próprio alvo), com a quantidade = menor das duas. Mesmos parâmetros da conta (meses, dias, seguranca, acertos). Exige 060.02.` */
    acoes.propostaTransferencia(req, res);
});
router.post('/transferencia', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Grava uma transferência entre setores em aberto: <code>{ origem, destino, producao, itens: [{ produto, quantidade (unidade base) }] }</code>, a ser efetuada na tela de Transferências. Exige 060.02 e 053.02.` */
    acoes.transferencia(req, res);
});
router.get('/:produto', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Prévia "por que comprar": a conta passo a passo e as listas de origem (estoque por setor, pedidos de compra e de venda com a idade, OS, transferências, empenhos, consumo mês a mês, fornecedores com o prazo, solicitações e cotações em aberto, entregas usadas no prazo). Mesmos filtros da listagem. Exige 060.01.` */
    necessidade.previa(req, res);
});

module.exports = router;
