var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var relatorio = require('../../controllers/compra/relatorio_transferencias');

/* Compras e Estoque > Estoque > Relatório de transferências (052.01; desktop VENDAS/RelMvtoInterno.pas).
   Só leitura: consulta em services/estoque/relatorio_transferencias.js. */

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções da tela: tipos de movimento, situações, setores das empresas liberadas, centros de custo, se o usuário pode ver o custo médio (053.08) e o preço de venda (053.09) e as tabelas de preço ativas dele (supervisor: todas). Exige 052.01.` */
    relatorio.opcoes(req, res);
});

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Relatório de transferências e requisições (movimentações internas), como o do desktop: movimentações do período pela data do movimento, na ordem situação, data do movimento, data da efetivação e código. Com <code>produtos=1</code>, cada movimentação traz os produtos e, com <code>valor</code>, o custo médio gravado no item (053.08) ou o preço da tabela (053.09), calculados na unidade base. <code>totais</code> traz movimentações, itens e o valor do filtro inteiro. Só setores de empresas liberadas (regras das telas de Requisições e de Transferências). Com <code>producao</code> ou <code>pedido</code>, o período é opcional. Cada movimentação traz a ordem de produção (com o produto fabricado) e o pedido. 422 sem o período (e sem ordem de produção nem pedido), com a data inicial depois da final ou exportando mais de 20.000 movimentações; 403 sem a permissão do valor ou com tabela não liberada. Exige 052.01.` */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Data do movimento a partir de (AAAA-MM-DD); obrigatória sem producao e sem pedido' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data do movimento até (AAAA-MM-DD); obrigatória sem producao e sem pedido' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'T = transferências (padrão), Q = requisições, todos' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: A (em aberto), R (aguardando entrada de saldo), E (efetuada), C (cancelada), X (estornada); vazio = todas' } */
    /* #swagger.parameters['requerente'] = { in: 'query', type: 'string', description: 'Código do requerente (cad_vend)' } */
    /* #swagger.parameters['origem'] = { in: 'query', type: 'string', description: 'Setor de origem (na requisição, o setor da baixa)' } */
    /* #swagger.parameters['destino'] = { in: 'query', type: 'string', description: 'Setor de destino (na requisição, o setor requisitante)' } */
    /* #swagger.parameters['centro_custo'] = { in: 'query', type: 'string', description: 'Centro de custo' } */
    /* #swagger.parameters['producao'] = { in: 'query', type: 'string', description: 'Código da ordem de produção ligada à movimentação' } */
    /* #swagger.parameters['com_producao'] = { in: 'query', type: 'string', description: '1 = só movimentações ligadas a alguma ordem de produção' } */
    /* #swagger.parameters['pedido'] = { in: 'query', type: 'string', description: 'Código do pedido de venda ligado à movimentação' } */
    /* #swagger.parameters['produtos'] = { in: 'query', type: 'string', description: '1 = traz os produtos de cada movimentação' } */
    /* #swagger.parameters['valor'] = { in: 'query', type: 'string', description: 'nenhum (padrão), custo (053.08) ou preco (053.09)' } */
    /* #swagger.parameters['tabela'] = { in: 'query', type: 'integer', description: 'Tabela de preços (com valor=preco)' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Tamanho da página (até 500; -1 = todas, até 20.000)' } */
    relatorio.index(req, res);
});

module.exports = router;
