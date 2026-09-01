var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var contas_receber = require("../../controllers/financeiro/contas_receber");

/* GET Contas Receber */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os títulos de contas a receber (tabela ct_receb).<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis — quando mais de um é informado, o resultado precisa atender a todos ao mesmo tempo (AND).<br><br>
            <b>Exemplo simples</b> — pendentes da filial 1: <code>GET /contas_receber?filial=1</code><br>
            <b>Exemplo combinando filtros</b> — títulos do cliente 340, tipo de recebimento 2, vencendo em julho/2026: <code>GET /contas_receber?cliente=340&tipo_recebimento=2&data_inicial=2026-07-01&data_final=2026-07-31</code><br>
            <b>Exemplo de busca textual</b> — por número de documento ou boleto: <code>GET /contas_receber?texto=12345</code><br><br>
            <b>Importante sobre permissão:</b> a listagem é sempre restrita pelo usuário autenticado (token), independente dos filtros enviados. Supervisor sempre acessa todos os títulos. Um usuário comum precisa da permissão 102.01 para acessar recebimentos (sem ela, a API retorna 403); com a permissão 102.14 ele vê os títulos de todos os vendedores, e sem ela fica restrito aos títulos em que é o próprio vendedor. Com a permissão 142.04, títulos já baixados (pagos) nunca são retornados, mesmo pedindo situacao=recebidos ou situacao=todos. Informar o parâmetro <code>vendedor</code> não contorna essas regras — para quem não tem acesso amplo, o filtro de vendedor é sempre forçado para o próprio usuário.` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a vencimento e ordem igual a asc. Padrão: codigo desc.', example: '[{campo:vencimento,ordem:asc}]' } */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Filtra pela situação do título. Valores aceitos: pendentes (padrão — sem data de pagamento válida), recebidos (com pagamento), caucao, cartorio, todos (ignora o filtro de pagamento).', example: 'pendentes' } */
        /* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'Define qual campo de data o data_inicial/data_final abaixo filtra. Valores: vencimento (padrão), lancamento, pagamento (ou recebido).', example: 'vencimento' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada ao campo definido em tipo_data.', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada ao campo definido em tipo_data.', example: '2026-07-31' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial/empresa.', example: 1 } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Código do cliente (o mesmo valor de codigo retornado pelo endpoint /cliente).', example: 340 } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Código do vendedor (colaborador). Só tem efeito para supervisores ou usuários com a permissão 102.14 — para os demais, é sempre forçado o próprio usuário logado, mesmo que outro valor seja enviado aqui.', example: 12 } */
        /* #swagger.parameters['plano_financeiro'] = { in: 'query', type: 'integer', description: 'Código do plano financeiro associado ao título.', example: 5 } */
        /* #swagger.parameters['tipo_recebimento'] = { in: 'query', type: 'integer', description: 'Código do tipo de recebimento (ex.: boleto, cartão, dinheiro).', example: 2 } */
        /* #swagger.parameters['competencia'] = { in: 'query', type: 'string', description: 'Competência do título, no formato usado no cadastro (geralmente AAAAMM).', example: '202607' } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Código do projeto (id_projeto).', example: 3 } */
        /* #swagger.parameters['id_atividade'] = { in: 'query', type: 'integer', description: 'Código da atividade do projeto.', example: 7 } */
        /* #swagger.parameters['agrup_destino'] = { in: 'query', type: 'integer', description: 'Código de agrupamento de destino.' } */
        /* #swagger.parameters['incluir_transferencias'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para incluir títulos de centro de custo marcado como transferência (por padrão são excluídos do resultado).', example: 'S' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre em documento, número do boleto e nome. Termine o texto com vírgula, ponto, mais, menos, asterisco ou aspas para buscar por código exato em vez de texto.', example: 'BOL-2026-001' } */
    contas_receber.index(req, res);
});

/* GET Verificar permissão antes de redirecionar */
router.get('/permissao/:acao', verificarjwt, (req, res) => {
    contas_receber.verificarPermissaoAcao(req, res);
});

/* GET Contas Receber (por ID) */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna um título de contas a receber pelo código, com filial, cliente, vendedor, série, tipo de recebimento, plano financeiro, centro de custo, projeto e o faturamento de origem (chave_mvto) já embutidos.<br><br>
            <b>Importante sobre permissão:</b> aplica a mesma regra de acesso do endpoint de listagem — supervisor sempre acessa; usuário comum precisa da permissão 102.01 (senão 403); sem a permissão 102.14 só acessa o título se for o próprio vendedor (senão 403); com a permissão 142.04, títulos já baixados retornam 403 mesmo que o usuário tenha acesso ao registro.` */
    contas_receber.read(req, res);
});

/* PUT Contas Receber */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza um título de contas a receber existente.<br><br>
            Aceita no body qualquer campo da tabela ct_receb (ex.: vencimento, valor, valor_pago, data_pagamento, cliente, vendedor, plano_financeiro, tipo_recebimento, historico).<br><br>
            <b>Permissão:</b> mesma regra de acesso do endpoint de listagem — supervisor sempre pode; usuário comum precisa da permissão 102.01 (senão 403); sem a permissão 102.14 só pode atualizar título em que é o próprio vendedor (senão 403).` */
    contas_receber.update(req, res);
});



/* POST Contas Receber */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um novo título de contas a receber.<br><br>
            Aceita no body os campos da tabela ct_receb (ex.: filial, cliente, vendedor, vencimento, valor, plano_financeiro, tipo_recebimento, centro_custo, id_projeto). data_cadastro é preenchida automaticamente com a data atual; data_pagamento e valor_pago são ignorados quando vazios/zerados, para não marcar o título como já baixado na criação.` */
    contas_receber.create(req, res);
});

/* DELETE Contas Receber */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais títulos de contas a receber pelo código. Aceita múltiplos códigos separados por vírgula no parâmetro id (ex.: /contas_receber/12,34,56).<br><br>
            <b>Permissão:</b> supervisor remove qualquer título; usuário comum precisa da permissão 102.01 (senão 403) e, sem a permissão 102.14, a exclusão é restrita aos títulos em que ele é o próprio vendedor (títulos de outros vendedores nesse lote simplesmente não são removidos).` */
    contas_receber.delete(req, res);
});

module.exports = router;
