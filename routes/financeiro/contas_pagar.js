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
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Situação do título, como a consulta do desktop. Valores aceitos: pendentes (padrão — sem valor pago, desconto diferente do valor, sem data de pagamento e sem inadimplência), pagos ou recebidos (com valor pago ou quitado só com desconto), perdidos (com data de inadimplência), todos (sem filtro de situação).', example: 'pendentes' } */
        /* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'Define qual campo de data o data_inicial/data_final abaixo filtra. Valores: vencimento (padrão), lancamento (data_lancamento), pagamento ou recebido (data_pagamento).', example: 'vencimento' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada ao campo definido em tipo_data.', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada ao campo definido em tipo_data.', example: '2026-07-31' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial/empresa.', example: 1 } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Código do projeto (id_projeto).', example: 3 } */
        /* #swagger.parameters['id_atividade'] = { in: 'query', type: 'integer', description: 'Código da atividade do projeto.', example: 7 } */
        /* #swagger.parameters['agrup_destino'] = { in: 'query', type: 'integer', description: 'Código de agrupamento de destino.' } */
        /* #swagger.parameters['incluir_transferencias'] = { in: 'query', type: 'string', description: 'Use N para tirar os títulos cujo plano financeiro não entra no resultado (total_result diferente de S); por padrão a lista traz todos, como a consulta do desktop.', example: 'N' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre pelo nome. Termine o texto com vírgula, ponto, mais, menos, asterisco ou aspas para buscar por código exato em vez de texto.', example: 'Fornecedor XYZ' } */
    contas_pagar.index(req, res);
});

/* GET Contas Pagar */
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Catálogo do filtro avançado da listagem de contas a pagar (campos, operadores, opções e filtros prontos).' */
	contas_pagar.filtros(req, res);
});

/* Planilhas com rateios e de cheques (controllers/financeiro/titulos_planilhas.js; desktop: PAGAR.pas, menu Exportar) */
var planilhas = require('../../controllers/financeiro/titulos_planilhas');
router.get('/planilha/rateios', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.description = `Planilha com rateios: uma linha por parte do rateio; título sem rateio sai em uma linha. Aceita os filtros e a ordem de GET /contas_pagar, até 50.000 títulos (mais: 422).
            Exige 115.01 e 115.05.` */
        planilhas.pagarRateios(req, res);
});
router.get('/planilha/cheques', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.description = `Planilha de cheques: uma linha por cheque próprio ou de terceiros usado no pagamento, só dos títulos pagos com cheque. Aceita os filtros e a ordem de GET /contas_pagar.
            Exige 115.01 e 115.05.` */
        planilhas.pagarCheques(req, res);
});
router.get('/:id/cheques_csv', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.description = `Cheques de terceiros usados no pagamento, no CSV do SAX desktop (CHEQUES_SAX_ddmmaa.csv, Windows-1252). Pagamento sem cheques de terceiros: 409. Exige 115.01 e 115.20.` */
        planilhas.chequesCsv(req, res);
});

/* Alteração dinâmica dos pagamentos (controllers/financeiro/contas_pagar_alteracao.js; desktop: AlteraTipoRecPag.pas, 152) */
var alteracao = require('../../controllers/financeiro/contas_pagar_alteracao');
router.post('/alteracao_dinamica/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Prévia da alteração dinâmica dos pagamentos (152.01 e 115.01): de → para por título, ignorados com o motivo, selos (nota fiscal, remessa, alçada, aprovado, rateio) e avisos.<br>
            Corpo: <code>{ selecao: { codigos: [..] } | { filtros: { ...parâmetros de GET /contas_pagar, inclusive avancado } }, alteracoes: { tipo_pagamento, plano_financeiro, centro_custo (0 = limpar),
            projeto: { id_projeto (0 = limpar), id_atividade }, vencimento: { modo: dias|meses|data, valor } }, offset, limit (-1 = todos, até 500), somente: alterar|ignorados }</code>.<br>
            Devolve <code>esperado</code> (códigos que serão alterados), que vai de volta na gravação. Até 500 títulos (mais: 422). Código inválido ou inativo: 422 com a lista. Título que o usuário não vê (empresa, fornecedor ou aprovação): 404.<br>
            Só títulos em aberto; pagos e agrupados ficam ignorados. Título de faturamento: vencimento 143.03, plano 143.04, tipo 143.05. Em remessa de pagamento: tipo e vencimento fixos. Com rateio: plano, centro e projeto pelo Ratear. Na alçada: avisa que a aprovação é reaberta. Teto de gastos: 403 sem a 115.22.` */
    alteracao.previa(req, res);
});
router.post('/alteracao_dinamica', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava a alteração dinâmica dos pagamentos (152.01) numa transação única: o mesmo corpo da prévia mais <code>esperado</code> (obrigatório, da prévia; sem ele: 422).
            Os títulos são lidos de novo com trava; se algum mudou desde a prévia (pago, agrupado, alterado ou incluído por outro usuário): 409 com a lista e nada é gravado.
            Comprador e acréscimo não são alterados. Auditoria por título e resumo no log do desktop.` */
    alteracao.efetivar(req, res);
});

/* Situações de cobrança e anexos (controllers/financeiro/titulos_situacoes.js e titulos_anexos.js) */
const situacoes = require('../../controllers/financeiro/titulos_situacoes').pagar;
const anexos = require('../../controllers/financeiro/titulos_anexos').pagar;
const correcao = require('../../controllers/financeiro/titulos_correcao');
router.post('/situacoes/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Confere a mudança de situação antes de gravar (mesmo corpo de POST /contas_pagar/situacoes): <code>total</code>, <code>valor_total</code>,
		<code>impedem</code> (títulos que não podem mudar, com o motivo) e <code>avisos</code> (situação que será encerrada, boleto no banco). Não grava nada.` */
	situacoes.previa(req, res);
});
router.post('/situacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Muda a situação dos títulos a pagar. Corpo: <code>{ codigos: [..], acao, data (padrão: hoje), motivo, tipo_pagamento, perc_multa, perc_juros }</code>.<br>
		Ações: <code>perdido_marcar</code> (motivo obrigatório) e <code>perdido_estornar</code> (102.11), <code>aceite_dar</code> e <code>aceite_retirar</code> (115.09). No aceite, tipo, multa e juros em branco mantêm os de cada título.<br>Tudo ou nada, até 500 títulos: já baixado ou agrupado em outro título impede (409 com <code>impedem</code>). Em remessa de pagamento: não vira perdido nem troca o tipo. Título fora da visibilidade: 404.` */
	situacoes.gravar(req, res);
});

/* Prévia e "Mais ações" da listagem (controllers/financeiro/contas_pagar_acoes.js) */
const acoes = require('../../controllers/financeiro/contas_pagar_acoes');
router.get('/rateios/divergentes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Títulos a pagar em que a soma do rateio não bate com o valor (diferença maior que 0,01, para mais ou para menos), pagos ou em aberto; os agrupados em outro título ficam fora. { total, limite: 300, data: [{ codigo, documento, fornecedor, valor, soma, diferenca, linhas, pago, motivo }] }; com motivo, o título não pode ser recalculado. Só os que o usuário vê. Permissão 115.21.' */
	acoes.rateiosDivergentes(req, res);
});
router.post('/rateios/recalcular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Recalcula o rateio dos títulos escolhidos: { codigos: [..] } (até 300, tudo ou nada). O valor de cada linha volta a ser o percentual sobre o valor do título, com os centavos na última; o rateio da baixa não muda. 409 com impedem quando algum não pode ser recalculado. Permissão 115.21.' */
	acoes.recalcularRateios(req, res);
});
router.get('/:id/rateios/recalculo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Antes e depois do rateio do título pelo valor dele, sem gravar: { titulo, linhas: [{ valor, valor_novo, percentual }], soma, diferenca, muda, motivo }. Vale também para título pago. Permissão 115.21.' */
	acoes.recalculoRateio(req, res);
});
router.get('/:id/resumo', verificarjwt, (req, res) => acoes.resumo(req, res));
router.get('/:id/baixa', verificarjwt, (req, res) => acoes.baixa(req, res));
router.get('/:id/agrupamento', verificarjwt, (req, res) => acoes.agrupamento(req, res));
router.get('/:id/rateios', verificarjwt, (req, res) => acoes.rateios(req, res));
router.put('/:id/rateios', verificarjwt, (req, res) => acoes.salvarRateios(req, res));
router.get('/:id/anexos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Anexos do título, sem o conteúdo, e os limites de envio (115.17).' */
	anexos.listar(req, res);
});
router.post('/:id/anexos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Inclui anexos no título (115.17): { arquivos: [{ nome, descricao, conteudo (base64) }] }. PDF, JPG, PNG, Word, Excel ou texto; até 5 por envio, 20 por título e 10 MB cada (422 com a lista dos problemas).' */
	anexos.incluir(req, res);
});
router.get('/:id/anexos/:anexo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Conteúdo do anexo (115.17); baixar=1 devolve como download.' */
	anexos.abrir(req, res);
});
router.delete('/:id/anexos/:anexo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Remove o anexo do título (115.17). O arquivo só é apagado quando nenhum outro registro o usa.' */
	anexos.remover(req, res);
});
/* Atualização monetária (controllers/financeiro/titulos_correcao.js) */
router.get('/:id/atualizacao_monetaria', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Prévia da atualização monetária de um título em moeda estrangeira (143.08): <code>moeda</code> (valor na moeda, cotação do título e a última cadastrada),
		<code>calculo</code> (cotação, valor novo e diferença) e <code>impedimento</code> (motivo que bloqueia a gravação). <code>?cotacao=</code> calcula com outra cotação. Não grava nada. Título sem moeda: 409.` */
	correcao.pagar.previa(req, res);
});
router.post('/:id/atualizacao_monetaria', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Atualiza o valor do título pela cotação da moeda (143.08). Corpo: <code>{ cotacao, valor_atual, lancar, conta, plano }</code>. Com <code>lancar: true</code>, a diferença
		vira um lançamento na conta (conta liberada ao usuário e plano operacional obrigatórios), na mesma transação. <code>valor_atual</code>: o valor visto na tela; se mudou, 409.
		Só título em aberto; pago, agrupado ou em remessa de pagamento: 409.` */
	correcao.pagar.gravar(req, res);
});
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
        /* #swagger.description = `Atualiza os campos informados no corpo da requisição para o título de contas a pagar identificado por :id. Regras aplicadas automaticamente: valor_pago nulo é normalizado para 0; id_projeto e depart enviados como string vazia são convertidos para null. <code>retrabalho_id</code> (opcional) liga o título a um retrabalho (<code>GET /retrabalho/busca</code>): vazio ou nulo = sem retrabalho; 422 se não existir ou for de empresa não liberada. Sem ele no corpo, o vínculo gravado é mantido.` */
    contas_pagar.update(req, res);
});

/* POST Contas Pagar */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um novo título de contas a pagar (tabela contas_pagar). A data de cadastro é preenchida automaticamente com a data atual. Se data_pagamento vier nula, vazia ou igual a 0000-00-00, o campo é removido do corpo antes de gravar; id_projeto e depart enviados como string vazia são convertidos para null. <code>retrabalho_id</code> (opcional) liga o título a um retrabalho (<code>GET /retrabalho/busca</code>): vazio ou nulo = sem retrabalho; 422 se não existir ou for de empresa não liberada. O valor do título entra no custo do retrabalho.` */
    contas_pagar.create(req, res);
});

/* POST Contas Pagar parcelado (botão "Parcelar" do cadastro do desktop) */
router.post('/parcelado', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um pagamento parcelado: os dados comuns (empresa, fornecedor, forma de pagamento, plano financeiro, comprador, projeto, retrabalho, histórico, data de lançamento) em <b>titulo</b> e cada parcela em <b>parcelas</b> (de 2 a 120), com documento, valor, vencimento, competência (MM/AAAA; sem ela, o mês do vencimento) e centro de custo (depart; sem ele, o de titulo). As parcelas são numeradas de 1 a N na ordem enviada. Tudo numa transação: com qualquer erro nada é gravado e a resposta é 422 com a lista, citando a parcela. Exige 115.02.<br><br><b>Exemplo</b>: <code>POST /contas_pagar/parcelado</code> com <code>{ "titulo": { "filial": 1, "fornecedor": 10, "tipo_pagamento": 2, "centro_custo": 5 }, "parcelas": [{ "documento": "NF 1/01-02", "valor": 50, "vencimento": "2026-12-10" }, { "documento": "NF 1/02-02", "valor": 50, "vencimento": "2027-01-10" }] }</code>` */
        /* #swagger.responses[200] = { description: 'Parcelas criadas: { codigos, quantidade, total }.' } */
    contas_pagar.createParcelado(req, res);
});

/* DELETE Contas Pagar */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais títulos de contas a pagar. Aceita uma lista de códigos separados por vírgula em :id para remoção em lote.<br><br>
            <b>Exemplo</b>: <code>DELETE /contas_pagar/12,13,14</code>` */
        /* #swagger.parameters['tarefas'] = { in: 'query', description: '1 = confirma a exclusão das tarefas ligadas aos títulos (sem ele, 409 com codigo confirmar_tarefas e a quantidade)', type: 'string' } */
    contas_pagar.delete(req, res);
});

module.exports = router;
