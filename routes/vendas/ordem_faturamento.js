var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ordens = require("../../controllers/vendas/ordem_faturamento");

/* GET ordens de faturamento */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as ordens de faturamento das empresas liberadas ao usuário, das mais novas para as mais antigas, com o valor total (na ordem de recebimentos, o valor pago dos títulos; nas outras, o total dos pedidos menos o desconto da ordem). <code>resumo</code> traz quantas estão em aberto (A), faturadas (F) e canceladas (C). Exige 330.01.<br><br>
        <b>Exemplo</b>: <code>GET /ordem_faturamento?situacoes=A,F&texto=matriz</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras (todas precisam aparecer): início do código, razão social ou fantasia da empresa, transação ou série.', example: 'matriz' } */
    /* #swagger.parameters['situacoes'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: A (em aberto), F (faturada), C (cancelada). Padrão: A.', example: 'A,F' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /ordem_faturamento/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e o resumo.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'faturamentos,venc_contrato' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;codigo&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos (até 20.000).', example: 100 } */
    ordens.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (situações e empresas) e filtros prontos do filtro avançado das ordens de faturamento. Exige 330.01.` */
    ordens.filtros(req, res);
});

/* GET opções do cadastro */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções do cadastro: empresas ativas liberadas ao usuário, se o multifaturamento está ligado (abas Garantia, Cortesia e Assinatura), o vencimento padrão dos contratos (mês seguinte), os tipos de seleção e de utilização. Com <code>empresa</code>, traz as transações de saída de cada tipo de faturamento, cada uma com as séries (e o tipo de nota da série: <code>servico</code> pede o item da lista de serviços, <code>comunicacao</code> pede o tipo de utilização) e o plano de contas padrão. Exige 330.01.` */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa (filial) das transações.', example: 1 } */
    /* #swagger.parameters['recebimentos'] = { in: 'query', type: 'string', description: 'S para a ordem de recebimentos (só transações com serviços).', example: 'N' } */
    ordens.opcoes(req, res);
});

/* GET contratos/pedidos disponíveis para uma ordem nova */
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Contratos/pedidos (ou parcelas recebidas, no tipo <code>recebimentos</code>) que podem entrar numa ordem nova, como a grade do cadastro do desktop: fora de outra ordem em aberto e com parcela não faturada, conforme o tipo. Cada linha traz o valor a faturar, o desconto padrão da ordem (o do pedido) e se o desconto pode ser mudado (separação "I"). No máximo 5.000 linhas (<code>limitado</code>). Exige 330.01.` */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'todos, orcamentos, os, contratos, lote, recebimentos ou pedidos.', example: 'pedidos' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'string', description: 'todas, qualquer (pedidos sem empresa) ou o código da empresa.', example: '1' } */
    /* #swagger.parameters['venc_contrato'] = { in: 'query', type: 'string', description: 'Mês dos contratos (MM/AAAA ou AAAA-MM); padrão: mês seguinte.', example: '01/2027' } */
    /* #swagger.parameters['lote'] = { in: 'query', type: 'integer', description: 'Lote de pedidos (tipo lote).', example: 12 } */
    /* #swagger.parameters['emissao_de'] = { in: 'query', type: 'string', format: 'date', description: 'Cadastro do pedido (lançamento do título nos recebimentos) a partir de.' } */
    /* #swagger.parameters['emissao_ate'] = { in: 'query', type: 'string', format: 'date' } */
    /* #swagger.parameters['baixa_de'] = { in: 'query', type: 'string', format: 'date', description: 'Data do pedido (pagamento do título nos recebimentos) a partir de.' } */
    /* #swagger.parameters['baixa_ate'] = { in: 'query', type: 'string', format: 'date' } */
    /* #swagger.parameters['vencimento_de'] = { in: 'query', type: 'string', format: 'date', description: 'Vencimento do título (só recebimentos).' } */
    /* #swagger.parameters['vencimento_ate'] = { in: 'query', type: 'string', format: 'date' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Nome ou código do cliente, código do pedido ou documento do título.' } */
    /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Vendedor do pedido.' } */
    /* #swagger.parameters['serie'] = { in: 'query', type: 'integer', description: 'Série de faturamento escolhida: só pedidos dessa série ou sem série.' } */
    /* #swagger.parameters['id_interna'] = { in: 'query', type: 'string', description: 'Parte da ID interna do pedido.' } */
    ordens.pedidos(req, res);
});

/* GET buscas do cadastro */
router.get('/lotes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lotes de pedidos fechados (descrição ou código), dos mais novos para os mais antigos, com a quantidade de pedidos. Exige 330.01.` */
    ordens.lotes(req, res);
});

router.get('/itens_servico', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Itens da lista de serviços (LC 116) pelo código do serviço ou palavras da descrição. Exige 330.01.` */
    ordens.itensServico(req, res);
});

router.get('/itens_nbs', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Itens da NBS de último nível (código de 12 caracteres), pelo código ou descrição. Exige 330.01.` */
    ordens.itensNbs(req, res);
});

router.get('/tributacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Códigos de tributação do município do item da lista de serviços. Exige 330.01.` */
    /* #swagger.parameters['item'] = { in: 'query', type: 'integer', description: 'Código do item da lista de serviços.', example: 105 } */
    ordens.tributacoes(req, res);
});

/* GET relatório da ordem */
router.get('/:id/relatorio', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do Visualizar/imprimir da ordem, como o desktop: <code>por</code>=pedido|produto, <code>valores</code>=S|N, <code>quantidade</code>=pedida|separada, <code>custo</code>=medio|ultimo, <code>rentabilidade</code>=1 e, por pedido, <code>produtos</code>, <code>parcelas</code> e <code>vendedores</code>=1. Exige 330.09.` */
    ordens.relatorio(req, res);
});

/* GET ordem de faturamento */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Ordem completa: dados de faturamento (com os nomes), contratos/pedidos ou parcelas ligados, faturamentos (notas) gerados e o que a situação permite (<code>permite.alterar</code> só em aberto, <code>permite.excluir</code> só sem faturamentos). Exige 330.01.` */
    ordens.read(req, res);
});

/* POST ordem de faturamento */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra a ordem (situação em aberto) e liga os contratos/pedidos (ou as parcelas, no tipo recebimentos). Empresa, transação, série e plano obrigatórios e conferidos na empresa; cada pedido precisa estar disponível para o tipo na hora de gravar; o desconto só muda no pedido com separação "I". Devolve <code>avisos</code> (ex.: transação que fatura pelo valor dos itens). Exige 330.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, transacao: 5, serie: 3, plano: 120, tipo: 'pedidos', venc_contrato: '01/2027', agrupar: 'N', item_servico: 0, tipo_utilizacao: 'OU', nao_faturar_frete: 'N', considerar_frete_recebimento: 'S', pedidos: [{ codigo: 1001, desconto: 0 }] } } */
    ordens.create(req, res);
});

/* PUT ordem de faturamento */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a ordem em aberto (409 se faturada ou cancelada): dados de faturamento, os pedidos que continuam (os tirados ficam livres, com as parcelas ligadas a esta ordem) e os descontos. O tipo, o lote e o vencimento dos contratos não mudam. Exige 330.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, transacao: 5, serie: 3, plano: 120, agrupar: 'N', pedidos: [{ codigo: 1001, desconto: 10 }] } } */
    ordens.update(req, res);
});

/* DELETE ordem de faturamento */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui a ordem sem faturamentos ligados e solta os pedidos e as parcelas. Com faturamentos, responde 409 com a lista em <code>faturamentos</code>: estorne a ordem no SAX desktop antes. Exige 330.05.` */
    ordens.delete(req, res);
});

module.exports = router;
