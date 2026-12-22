var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var conciliacao_cartao = require("../../controllers/financeiro/conciliacao_cartao");

/* GET Empresas com a integração Conciliadora ativa */
router.get('/empresas', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Empresas com a integração com a Conciliadora ativa (<b>conciliadora</b> verdadeiro) ou com conta de cartão ativa (importação da planilha da Iugu) que o usuário pode consultar (quem não é supervisor vê só as filiais liberadas). Permissão 433.87.` */
    conciliacao_cartao.empresas(req, res);
});

/* GET Prévia da conciliação de cartões */
router.get('/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Consulta na Conciliadora os pagamentos de cartão do período (data de pagamento) e localiza cada um nos lançamentos de cartão, com as regras do SAX desktop. Somente leitura: nada é gravado. Cada item vem com <b>situacao</b> (LOCALIZADO ou NAO_LOCALIZADO, como no desktop), <b>grupo</b> (prontos, atencao, nao_localizados, ajustes ou baixados; ajuste já lançado como despesa vem em baixados com <b>despesa</b>), o lançamento localizado ou os candidatos e o <b>motivo</b> quando não localizado. O resultado fica 10 minutos em memória; use atualizar=1 para consultar de novo. Permissão 433.87.` */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', required: true, description: 'Código da empresa/filial com a integração ativa.', example: 1 } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', required: true, description: 'Data de pagamento inicial (até 31 dias de período).', example: '2026-10-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data de pagamento final. Padrão: a inicial.', example: '2026-10-31' } */
        /* #swagger.parameters['atualizar'] = { in: 'query', type: 'string', description: 'Envie 1 para ignorar o resultado guardado e consultar a Conciliadora de novo.', example: '1' } */
        /* #swagger.parameters['arquivo'] = { in: 'query', type: 'string', description: 'Chave de uma planilha importada em /conciliacao_cartao/arquivo: devolve a prévia dela (sem as datas); 409 se não estiver mais guardada.' } */
    conciliacao_cartao.previa(req, res);
});

/* POST Importar a planilha de movimento da Iugu */
router.post('/arquivo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lê a planilha de movimento da Iugu (XLS, XLSX ou CSV em base64) e localiza cada fatura recebida nos lançamentos de cartão da conta: o NSU ou o Controle do cartão deve ser o código da fatura (coluna Código) ou o começo dele com 6 caracteres ou mais, na mesma parcela, com diferença de até R$ 0,05. Não grava nada: devolve a prévia no mesmo formato de /previa, com <b>arquivo</b> (a chave para conciliar, lançar ajustes e consultar a prévia), a conferência do saldo e as linhas ignoradas (saque, estorno...). Não exige a integração com a Conciliadora. 422 se o arquivo não for a planilha da Iugu ou se o saldo não fechar. Permissão 433.87.` */
        /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, conta: 6, nome: 'movimento.xls', conteudo: 'base64' } } */
    conciliacao_cartao.importarArquivo(req, res);
});

/* GET Lançamentos para o vínculo manual */
router.get('/candidatos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lançamentos de cartão em aberto que podem ser do pagamento (id da Conciliadora, de uma prévia consultada). Sem texto: sugestões (mesmo NSU sem zeros à esquerda, mesma autorização ou valor próximo), das mais parecidas para as menos; com texto: NSU, autorização, documento ou valor bruto. Lançamentos já usados por outro pagamento vêm com em_uso. Resposta { data, total }. Permissão 433.87.` */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', required: true, example: 1 } */
        /* #swagger.parameters['id'] = { in: 'query', type: 'string', required: true, description: 'Id do pagamento na Conciliadora.', example: '91400342.00' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'NSU, autorização, documento ou valor (150,00).' } */
        /* #swagger.parameters['escopo'] = { in: 'query', type: 'string', description: 'empresa (padrão) ou todas (empresas liberadas para o usuário).' } */
    conciliacao_cartao.candidatos(req, res);
});

/* POST Vínculo manual */
router.post('/vinculo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vincula o pagamento da Conciliadora a um lançamento de cartão (tabela conciliacao_manual_conciliadora do desktop; troca o vínculo se já houver). 409 se o lançamento já foi baixado ou já é de outro pagamento. Devolve o item localizado de novo e o resumo da prévia. Permissão 433.87.` */
        /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, id: '91400342.00', movimento_cartao_id: 22 } } */
    conciliacao_cartao.vincular(req, res);
});

/* DELETE Vínculo manual */
router.delete('/vinculo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove o vínculo manual do pagamento. Devolve o item localizado de novo e o resumo da prévia. Permissão 433.87.` */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', required: true, example: 1 } */
        /* #swagger.parameters['id'] = { in: 'query', type: 'string', required: true, example: '91400342.00' } */
    conciliacao_cartao.desvincular(req, res);
});

/* POST Conciliar (baixar) pagamentos da prévia */
router.post('/conciliar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Baixa os pagamentos selecionados da prévia (devem estar prontos e sem pendência), com as mesmas gravações do SAX desktop: lote em conciliacao_conciliadora, crédito do bruto em mv_conta já conciliado, contas a pagar da taxa e da antecipação baixadas e conciliadas, cartao_mvtos baixado e item_conciliacao_conciliadora. Tudo numa transação: com erro, nada é gravado. Permissão 433.87.` */
        /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, data_inicial: '2026-10-01', data_final: '2026-10-30', ids: ['91400250.00'], arquivo: '' } } */
    conciliacao_cartao.conciliar(req, res);
});

/* GET Lotes de conciliação */
router.get('/conciliacoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Conciliações de cartão da empresa (feitas na web ou no desktop), das mais recentes para as mais antigas, com quantidade e valor bruto dos itens. Permissão 433.87.` */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', required: true, example: 1 } */
    conciliacao_cartao.conciliacoes(req, res);
});

/* GET Itens do lote */
router.get('/conciliacoes/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Itens (lançamentos de cartão) de uma conciliação. Permissão 433.87.` */
    conciliacao_cartao.itensConciliacao(req, res);
});

/* GET Histórico do lote */
router.get('/conciliacoes/:id/historico', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Histórico do lote (gravação e estorno), paginado por offset e limit. Permissões 433.87 e 065.01.` */
    conciliacao_cartao.historicoConciliacao(req, res);
});

/* GET Histórico de um pagamento da prévia */
router.get('/historico', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Histórico de um pagamento: vínculo manual (gravado, trocado, removido) e os lotes em que foi conciliado ou lançado como despesa, paginado por offset e limit. 409 quando o pagamento não está numa prévia guardada nem num lote da empresa. Permissões 433.87 e 065.01.` */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', required: true, example: 1 } */
        /* #swagger.parameters['id'] = { in: 'query', type: 'string', required: true, example: '91400342.00' } */
    conciliacao_cartao.historico(req, res);
});

/* POST Estornar lote */
router.post('/conciliacoes/:id/estornar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Estorna a conciliação como o SAX desktop: apaga os lançamentos do bruto e da taxa (acertando os saldos pelo valor lançado), as contas a pagar da taxa e da antecipação, desfaz a baixa dos cartões e marca o lote como ESTORNADO. Permissões 433.88 e 158.03.` */
    conciliacao_cartao.estornar(req, res);
});

/* GET Aviso de pagamentos prontos (menu) */
router.get('/avisos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Pagamentos prontos para conciliar (sem pendência) por empresa liberada para o usuário, do dia 1 do mês até hoje, calculados pela rotina agendada (07:00, 12:00 e 17:00). Sem resumo recente, dispara a consulta em segundo plano. Sem a permissão 433.87, devolve lista vazia.` */
    conciliacao_cartao.avisos(req, res);
});

/* GET Contas de cartão para lançar os ajustes da adquirente */
router.get('/ajustes/contas', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Contas de cartão (conta movimento ativa com cartão ativo) da empresa, com a configuração da taxa da Conciliadora (fornecedor, plano financeiro, centro de custo e tipo de pagamento, com os nomes) e taxa_configurada. <b>padrao</b>: a conta mais usada pelos lançamentos localizados da prévia do período (se guardada). Permissão 433.87.` */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', required: true, example: 1 } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Período da prévia (para a conta padrão).' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
    conciliacao_cartao.contasAjustes(req, res);
});

/* POST Lançar ajustes da adquirente como despesa */
router.post('/ajustes/lancar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lança os ajustes da adquirente selecionados da prévia (grupo ajustes, ainda não lançados; tudo ou nada, 422 com os recusados) como contas a pagar já baixadas e conciliadas na conta de cartão escolhida, pelo valor absoluto e na data de pagamento do ajuste, com o fornecedor e o tipo de pagamento da taxa da conta (422 se a conta não tiver essa configuração). O plano financeiro e o centro de custo são os da taxa da conta, salvo quando o corpo traz plano (conta de lançamento ativa) e/ou centro (centro ativo, ou 0 para sem centro): valem só para este lançamento (422 se inválidos). Grava um lote em conciliacao_conciliadora (os ajustes e os títulos ficam no CONTEUDO_JSON, sem itens), que o estorno do lote desfaz. Permissão 433.87.` */
        /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, data_inicial: '2026-11-01', data_final: '2026-11-18', ids: ['970000101'], conta: 3, plano: 342, centro: 0, arquivo: '' } } */
    conciliacao_cartao.lancarAjustes(req, res);
});

module.exports = router;
