var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dre_variavel = require("../../controllers/financeiro/dre_variavel");

/* GET variáveis do DRE */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as variáveis do DRE cadastradas no banco _financeiro.<br><br>
        <b>Filtros disponíveis:</b> texto (código, nome ou identificador), ativo (S/N), origem (C calculada / D digitada), data_inicial, data_final, avancado, somente_total=1 e colunas.<br><br>
        <b>Exemplo</b> — variáveis ativas: <code>GET /dre_variavel?ativo=S</code>` */

    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos.', example: 100 } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON válido. Padrão: codigo desc.', example: '[{&quot;campo&quot;:&quot;nome&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial de cadastro (AAAA-MM-DD).', example: '2026-01-01' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final de cadastro (AAAA-MM-DD).', example: '2026-12-31' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra por situação de ativo. Valores: S ou N.', example: 'S' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca textual em código, nome ou identificador.', example: 'cmv' } */
    dre_variavel.index(req, res);
});

/* GET variáveis que o sistema calcula (lista do cadastro) */
router.get('/calculaveis', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `O que o DRE calcula sozinho (cmv, faturamento e frete, das notas de venda; juros, multas e descontos, dos títulos baixados), com o nome sugerido, como é calculado, as variáveis que já usam cada cálculo e usa_transacoes (false nos cálculos dos títulos). Usada na lista "Cálculo" do cadastro quando a origem é "Calculada pelo sistema".` */
    dre_variavel.calculaveis(req, res);
});

/* GET transações para a lista própria da variável calculada */
router.get('/transacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Transações de saída de venda, prestação, devolução de compra ou outra e as de devolução de venda, que são de entrada (com ou sem "Gerar BI", ativas e inativas), das empresas liberadas ao usuário: opções da lista própria de transações da variável calculada. Cada uma traz ent_sai (E/S) e tipo_nome ("Devolução de venda" ou "Devolução de compra" no tipo D).` */
    dre_variavel.transacoesParaEscolha(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado de Variáveis de DRE.` */
    dre_variavel.filtros(req, res);
});

/* GET cálculo do CMV para o DRE */
router.get('/cmv', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `CMV (custo das mercadorias vendidas) como o SAX desktop: itens de produto das notas das transações de venda escolhidas (só as com "Gerar BI"; padrão: todas as de saída com a marca), do lado de saída, pela data de saída, com a quantidade convertida pela unidade padrão de entrada, menos as devoluções de venda; só empresas liberadas. Devolve também o faturamento (total do item menos o desconto) e o frete (frete do item) das mesmas notas, as variáveis calculadas "faturamento" e "frete". Exige 149.01.<br><br>
        <b>Filtros disponíveis:</b> de/ate (AAAA-MM) ou mes/ano, filial, transacoes (filial:código), custo (medio|ultimo), descontar_devolucoes (S|N).` */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', required: true, description: 'Mês de competência (1-12 ou 01-12).', example: '09' } */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'string', required: true, description: 'Ano de competência (AAAA).', example: '2026' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial.', example: 1 } */
    /* #swagger.parameters['transacoes'] = { in: 'query', type: 'string', description: 'Transações (filial:código) separadas por vírgula.', example: '1:2,1:6' } */
    /* #swagger.parameters['custo'] = { in: 'query', type: 'string', description: 'medio ou ultimo.', example: 'medio' } */
    dre_variavel.calcularCmv(req, res);
});

/* GET variável do DRE por ID */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna os detalhes de uma variável do DRE pelo código.` */
    dre_variavel.read(req, res);
});

/* PUT variável do DRE */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Atualiza os dados de uma variável do DRE existente.<br><br>
        <b>Corpo da requisição:</b> nome, identificador, origem (C|D), calculo (cmv|faturamento|frete|juros_recebidos|multas_recebidas|desconto_concedido|juros_pagos|multas_pagas|desconto_recebido, na origem C), transacoes_modo (B = com "Gerar BI", L = lista própria), transacoes (["empresa:transação", ...] no modo L), descricao, ativo (S/N).` */
    dre_variavel.update(req, res);
});

/* POST variável do DRE */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cria uma nova variável do DRE.<br><br>
        <b>Corpo da requisição:</b> nome e identificador (obrigatórios, identificador único), origem (C calculada pelo sistema; D digitada no DRE), calculo (cmv|faturamento|frete|juros_recebidos|multas_recebidas|desconto_concedido|juros_pagos|multas_pagas|desconto_recebido, obrigatório na origem C), transacoes_modo (B = com "Gerar BI", padrão; L = lista própria), transacoes (["empresa:transação", ...], obrigatório no modo L), descricao, ativo (S/N).` */
    dre_variavel.create(req, res);
});

/* DELETE variável do DRE */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Remove uma ou mais variáveis do DRE, tudo ou nada: calculada pelo sistema, usada em modelo ou com valores digitados responde 409.<br><br>
        <b>Exclusão em lote:</b> envie múltiplos códigos separados por vírgula em :id.` */
    dre_variavel.delete(req, res);
});

module.exports = router;
