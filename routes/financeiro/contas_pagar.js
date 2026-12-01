var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var contas_pagar = require("../../controllers/financeiro/contas_pagar");
var importacao = require("../../controllers/financeiro/contas_pagar_importacao");

// Financeiro > Utilitários > Importar contas a pagar (planilha no layout do desktop)
router.post('/importacao/conferir', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro']
           #swagger.description = `Confere a planilha da importação (uImportarContasPagar.pas): <b>cabecalho</b> (FILIAL; DOCUMENTO; FORNECEDOR; NOME; VALOR;
           VENCIMENTO; HISTORICO; CENTRO_CUSTO; TIPO_PAGAMENTO; DATA_LANCAMENTO; SERIE; COMPETENCIA; PLANO_FINANCEIRO; CNPJ/CPF; PROJETO; ATIVIDADE) e
           <b>linhas</b> (até 2.000). Devolve cada linha com os erros (impedem a importação) e os avisos (título repetido no arquivo ou já lançado),
           sem gravar. Exige 115.18.` */
        importacao.conferir(req, res);
});
router.post('/importacao', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro']
           #swagger.description = `Importa a planilha (mesmo corpo da conferência): tudo numa transação; com qualquer linha com erro, nada é gravado (422 com
           a lista). Os títulos nascem em aberto e sem aprovação, como no desktop, e cada um vai para o log de auditoria. Exige 115.18.` */
        importacao.importar(req, res);
});

/* GET Contas Pagar */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os títulos de contas a pagar (tabela contas_pagar), com fornecedor e filial associados embutidos em cada registro.<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis — quando mais de um é informado, o resultado precisa atender a todos ao mesmo tempo (AND). Quando nenhum filtro de situação é informado, o padrão é trazer apenas os títulos pendentes.<br><br>
            <b>Exemplo simples</b> — pendentes da filial 1: <code>GET /contas_pagar?filial=1</code><br>
            <b>Exemplo combinando filtros</b> — títulos do fornecedor, vencendo em julho/2026: <code>GET /contas_pagar?data_inicial=2026-07-01&data_final=2026-07-31</code><br>
            <b>Exemplo de busca textual</b> — por nome: <code>GET /contas_pagar?texto=Fornecedor</code><br><br>
            Exige a permissão 115.01 (Consultar); sem ela responde 403 com o caminho da liberação. Só as empresas liberadas ao usuário.` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a vencimento e ordem igual a asc. Padrão: codigo desc.', example: '[{campo:vencimento,ordem:asc}]' } */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Filtra pela situação do título. Valores aceitos: pendentes (padrão — sem data de pagamento válida), recebidos (título já pago, com data de pagamento válida), caucao (com data de caução válida), cartorio (com data de cartório válida), todos (ignora o filtro de pagamento).', example: 'pendentes' } */
        /* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'Define qual campo de data o data_inicial/data_final abaixo filtra. Valores: vencimento (padrão), lancamento (data_lancamento), pagamento ou recebido (data_pagamento).', example: 'vencimento' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada ao campo definido em tipo_data.', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada ao campo definido em tipo_data.', example: '2026-07-31' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial/empresa.', example: 1 } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Código do projeto (id_projeto).', example: 3 } */
        /* #swagger.parameters['id_atividade'] = { in: 'query', type: 'integer', description: 'Código da atividade do projeto.', example: 7 } */
        /* #swagger.parameters['agrup_destino'] = { in: 'query', type: 'integer', description: 'Código de agrupamento de destino.' } */
        /* #swagger.parameters['incluir_transferencias'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para incluir títulos cujo plano financeiro (centro_custo) esteja marcado como transferência (total_result diferente de S); por padrão esses títulos são excluídos do resultado.', example: 'S' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre pelo nome. Termine o texto com vírgula, ponto, mais, menos, asterisco ou aspas para buscar por código exato em vez de texto.', example: 'Fornecedor XYZ' } */
    contas_pagar.index(req, res);
});

/* GET Contas Pagar */
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Catálogo do filtro avançado da listagem de contas a pagar (campos, operadores, opções e filtros prontos).' */
	contas_pagar.filtros(req, res);
});

/* Prévia e "Mais ações" da listagem (controllers/financeiro/contas_pagar_acoes.js) */
const acoes = require('../../controllers/financeiro/contas_pagar_acoes');
router.get('/:id/resumo', verificarjwt, (req, res) => acoes.resumo(req, res));
router.get('/:id/baixa', verificarjwt, (req, res) => acoes.baixa(req, res));
router.get('/:id/agrupamento', verificarjwt, (req, res) => acoes.agrupamento(req, res));
router.get('/:id/rateios', verificarjwt, (req, res) => acoes.rateios(req, res));
router.put('/:id/rateios', verificarjwt, (req, res) => acoes.salvarRateios(req, res));
router.get('/:id/historico', verificarjwt, (req, res) => acoes.historico(req, res));
router.post('/:id/historico', verificarjwt, (req, res) => acoes.incluirHistorico(req, res));
router.post('/:id/duplicar', verificarjwt, (req, res) => acoes.duplicar(req, res));
router.get('/:id/recibo', verificarjwt, (req, res) => acoes.recibo(req, res));

router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna um título de contas a pagar específico pelo código, com filial, fornecedor, comprador, série, tipo de pagamento, plano financeiro, centro de custo e projeto associados embutidos no resultado. O campo historico (armazenado como blob) é convertido para texto na resposta.` */
    contas_pagar.read(req, res);
});

/* PUT Aprovação do pagamento */
router.put('/:id/aprovacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Aprova ({ "aprovado": true }) ou retira a aprovação ({ "aprovado": false }) do pagamento do título: grava LIBERADO_PAGAMENTO, APROVADOR_ID (usuário) e DATA_APROVACAO. Permissão 115.16 (Aprovar pagamento). Ver docs/faturamento_app_whatsapp.md.` */
    contas_pagar.aprovacao(req, res);
});

/* PUT Contas Pagar */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza os campos informados no corpo da requisição para o título de contas a pagar identificado por :id. Regras aplicadas automaticamente: valor_pago nulo é normalizado para 0; id_projeto e depart enviados como string vazia são convertidos para null.` */
    contas_pagar.update(req, res);
});

/* POST Contas Pagar */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um novo título de contas a pagar (tabela contas_pagar). A data de cadastro é preenchida automaticamente com a data atual. Se data_pagamento vier nula, vazia ou igual a 0000-00-00, o campo é removido do corpo antes de gravar; id_projeto e depart enviados como string vazia são convertidos para null.` */
    contas_pagar.create(req, res);
});

/* POST Contas Pagar parcelado (botão "Parcelar" do cadastro do desktop) */
router.post('/parcelado', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um pagamento parcelado: os dados comuns (empresa, fornecedor, forma de pagamento, plano financeiro, comprador, projeto, histórico, data de lançamento) em <b>titulo</b> e cada parcela em <b>parcelas</b> (de 2 a 120), com documento, valor, vencimento, competência (MM/AAAA; sem ela, o mês do vencimento) e centro de custo (depart; sem ele, o de titulo). As parcelas são numeradas de 1 a N na ordem enviada. Tudo numa transação: com qualquer erro nada é gravado e a resposta é 422 com a lista, citando a parcela. Exige 115.02.<br><br><b>Exemplo</b>: <code>POST /contas_pagar/parcelado</code> com <code>{ "titulo": { "filial": 1, "fornecedor": 10, "tipo_pagamento": 2, "centro_custo": 5 }, "parcelas": [{ "documento": "NF 1/01-02", "valor": 50, "vencimento": "2026-12-10" }, { "documento": "NF 1/02-02", "valor": 50, "vencimento": "2027-01-10" }] }</code>` */
        /* #swagger.responses[200] = { description: 'Parcelas criadas: { codigos, quantidade, total }.' } */
    contas_pagar.createParcelado(req, res);
});

/* DELETE Contas Pagar */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais títulos de contas a pagar. Aceita uma lista de códigos separados por vírgula em :id para remoção em lote.<br><br>
            <b>Exemplo</b>: <code>DELETE /contas_pagar/12,13,14</code>` */
    contas_pagar.delete(req, res);
});

module.exports = router;
