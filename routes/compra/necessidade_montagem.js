var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var necessidade = require('../../controllers/compra/necessidade_montagem');
var criarMontagem = require('../../controllers/compra/criar_montagem');

/* Compras e Estoque > Montagem > Necessidades de montagem (335). A conta fica em services/compras/necessidade_montagem.js;
   a listagem e a prévia em controllers/compra/necessidade_montagem.js. Gerar e acrescentar a lote gravam pelo
   POST/PUT /lote_montagem (063.02 / 063.03). "Criar Montagem" fica em controllers/compra/criar_montagem.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Lotes de montagem'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Necessidade de montagem por item de pedido (pedido × sequência): não faturado, já em lote para o item, estoque real no setor do pedido (fórmula de Parâmetros), montando, mínimo, disponível (consumido da previsão mais antiga para a mais nova) e necessidade. Filtros: <code>setor</code>, <code>empresa</code> (número | qualquer), <code>cliente</code>, <code>vendedor</code>, <code>data_pedido_inicial/final</code>, <code>data_cadastro_inicial/final</code>, <code>situacao</code> (aberto,parcial,orcamento), <code>destacados</code> (S), <code>acabados</code> (S | N), <code>considerar</code> (S | N), <code>texto</code>, <code>linhas</code> (pedido:sequencia,...), <code>ordem</code>, <code>offset</code>, <code>limit</code> (-1 = todos), <code>somente_total=1</code>, <code>recalcular=1</code> (refaz a conta sem o cache), <code>avancado</code> (filtro avançado em JSON, campos em <code>/necessidade_montagem/filtros</code>; só esconde linhas, sem mudar a conta; 422 se inválido) e <code>colunas</code> (colunas da grid, separadas por vírgula, catálogo em <code>/grid_preferencia/necessidade_montagem</code>). Cada linha traz também a composição (<code>tem_composicao</code>, <code>composicao_personalizada</code>), <code>pronta_entrega</code> e <code>previsao_vencida</code>. Cache de 60 s. Exige 335.01.` */
    necessidade.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Lotes de montagem'] */
    /* #swagger.description = `Setores e empresas liberados, fórmula do estoque real e permissões da tela (063.01, 063.02, 063.03, 063.05). Exige 335.01.` */
    necessidade.opcoes(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Lotes de montagem'] */
    /* #swagger.description = `Filtro avançado das necessidades de montagem: campos (pedido, cliente, produto e números da conta) com os operadores e as opções das listas, e os filtros prontos. Exige 335.01.` */
    necessidade.filtros(req, res);
});
router.get('/item/:pedido/:sequencia', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Lotes de montagem'] */
    /* #swagger.description = `Prévia do item: a conta passo a passo, a composição (do pedido ou da engenharia) × <code>montar</code> com o estoque de cada componente no setor e os lotes abertos do produto. Mesmos filtros da listagem. Exige 335.01.` */
    necessidade.previa(req, res);
});
router.get('/criar_montagem', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Lotes de montagem'] */
    /* #swagger.description = `Confere os itens de pedido marcados para "Criar Montagem" e devolve o pedido, os itens e o último produto montado usado. Exige 335.01 e 063.02. Itens de pedidos diferentes, já faturados, em outro lote aberto ou com lote/série separado: 422 com a lista em problemas. Pedido que não está aprovado: 409.` */
    /* #swagger.parameters['itens'] = { in: 'query', description: 'Itens no formato pedido:sequencia, separados por vírgula', required: true, type: 'string' } */
    criarMontagem.previa(req, res);
});
router.post('/criar_montagem', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Lotes de montagem'] */
    /* #swagger.description = `Abre um lote de montagem em que os itens marcados de um pedido são os componentes de um produto montado. O pedido só muda na finalização do lote: os itens saem e o produto montado entra no lugar, com o mesmo valor. Sem setor, usa o do pedido. Exige 335.01 e 063.02. Mesmas recusas da conferência (GET).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { itens: ['1520:1', '1520:2'], produto: 716, quantidade: 1, setor: 2, observacao: '' } } */
    criarMontagem.criar(req, res);
});

module.exports = router;
