var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var documentos = require('../../controllers/financeiro/faturamento_documentos');
var tributos = require('../../controllers/financeiro/faturamento_tributos');

/*
 * Documentos e consultas fiscais do Gerenciador de faturamentos (controllers/financeiro/faturamento_documentos.js).
 * Montado em /faturamentos ANTES de routes/financeiro/faturamentos.js (que tem GET /:id e capturaria
 * /informacoes_fiscais).
 */

router.get('/informacoes_fiscais', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Informações fiscais dos produtos (exportação do Gerenciador de faturamentos): um registro por item (produto ou serviço) das notas dos filtros da listagem, com nota, cliente/fornecedor, NCM, CFOP, CST/CSOSN, CST do IPI, PIS e COFINS, bases, alíquotas e valores de ICMS, ICMS ST, IPI, PIS, COFINS, FCP, FCP ST, DIFAL e ISS.<br><br>
	   Aceita os filtros da listagem GET /faturamentos: texto, data_inicial, data_final, filial, serie, situacao_nfe, ent_sai, cli_for, fornecedor, vendedor e avancado (filtro avançado). somente_total=1 devolve { total, notas }. limit (padrão 100, -1 = todos, até 200.000) e offset.<br>
	   Exige 033.05 (Relatórios); empresa não liberada: 403; filtro avançado inválido: 422.` */
	/* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data de saída/entrada inicial (AAAA-MM-DD).' } */
	/* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data de saída/entrada final (AAAA-MM-DD).' } */
	/* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a quantidade de itens e de notas.' } */
	documentos.informacoesFiscais(req, res);
});

router.post('/impostos_xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Atualiza os impostos das notas pelos XML de NF-e autorizada (sem falar com a SEFAZ), como o "Atualizar impostos via XML" do SAX desktop: a nota é localizada pela chave e recebe os totais de ICMS, ICMS ST, desonerado, monofásico, II, IPI, PIS, COFINS, FCP, FCP ST e DIFAL; os itens recebem CST, alíquotas e bases.<br>
	   Corpo: { arquivos: [{ nome, conteudo }] } (texto do XML, até 50 arquivos de 5 MB). ?simular=1 só localiza as notas.<br>
	   Todas as notas são gravadas numa única transação, com log de alteração. Resposta: { atualizadas, encontradas, resumo: [{ arquivo, situacao (atualizada, encontrada, nao_encontrada, mes_fechado, chave_invalida, invalido, repetido), mensagem, nota, avisos }] }.<br>
	   Exige 033.44 (403 com o caminho). Nota de empresa não liberada conta como não encontrada.` */
	documentos.impostosXml(req, res);
});

router.get('/:id/documento/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Dados dos impressos do faturamento gerados em PDF pelo SAX Web. tipo: faturamento (033.02; só nota sem documento fiscal eletrônico — NF-e, NFC-e e NFS-e respondem 422 porque o DANFE continua no SAX desktop), declaracao (033.18; Declaração de isenção de CSLL e PIS/Pasep, só saída com serviços e com o texto configurado na empresa), remessa (033.02; formulário de remessa) e envio (033.02; declaração de conteúdo para envio).<br>
	   ?verificar=1 só confere as regras ({ pode, reimpressao }). Nota fora da visibilidade: 404.` */
	/* #swagger.parameters['tipo'] = { in: 'path', type: 'string', description: 'faturamento, declaracao, remessa ou envio.' } */
	documentos.documento(req, res);
});

router.post('/:id/impresso', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Marca o faturamento como impresso (cad_nf.IMPRESSO = S) depois que o SAX Web gera o PDF, com log de alteração e o texto de impressão/reimpressão do desktop. Exige 033.02; nota com documento eletrônico ou série sem impressão: 422.' */
	documentos.impresso(req, res);
});

router.get('/:id/email_faturamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Destinatários do envio do faturamento não fiscal por e-mail (cliente/fornecedor e transportadora) e a data do envio anterior (DATA_ENVIO_EMAIL_NFE). Exige 033.20; nota com documento eletrônico ou de série de terceiros: 422.' */
	documentos.emailInfo(req, res);
});

router.post('/:id/email_faturamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Envia o PDF do faturamento não fiscal (gerado pelo SAX Web) por e-mail, pelo servidor de e-mail da empresa da nota, e grava a data do envio com log. Corpo: { para: &quot;a@b.com; c@d.com&quot;, mensagem, pdf (base64), arquivo }. Exige 033.20 (403); dados inválidos ou e-mail da empresa não configurado: 422; recusa do servidor de e-mail: 502.' */
	documentos.email(req, res);
});

router.get('/:id/tributos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Tributos do faturamento, só para leitura: totais da nota (bases e valores de ICMS, ICMS ST, IPI, PIS, COFINS, CSLL, FCP, FCP ST, DIFAL, monofásico, desonerado, II, ISS e justificativas) e de cada item (CFOP, CST, alíquotas, bases e valores). A alteração é em /faturamentos/:id/tributos/edicao. Exige 033.19.' */
	documentos.tributos(req, res);
});

/* Alteração dos tributos da nota (controllers/financeiro/faturamento_tributos.js) */
router.get('/:id/tributos/edicao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'A nota para a tela Alterar tributos: editavel (pode, motivo, campos liberados, recalcular), catalogo dos campos por imposto, totais, itens com os valores e o IBS/CBS, e versao (enviada de volta ao gravar). NF-e autorizada, denegada ou cancelada: só PIS e COFINS. NF-e transmitida ou pendente na SEFAZ, ou nota de mês fiscal fechado: nada, com o motivo. Exige 033.19.' */
	tributos.edicao(req, res);
});
router.post('/:id/tributos/calcular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Bases e valores dos itens com o CST e as alíquotas digitados, pelo serviço de tributação, sem gravar. Corpo: { itens: [{ item, cst, aliq_icms, ... , ibscbs }] }. Devolve só os impostos que dependem do que mudou. Exige 033.19.' */
	tributos.calcular(req, res);
});
router.post('/:id/tributos/recalcular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Recalcula a nota inteira pelas regras fiscais (inclusive os itens digitados). Corpo: { versao, gravar }. Sem gravar, devolve só o antes e depois (diferencas, parcelas, impedimento). 409 se as parcelas a receber não podem ser refeitas, se a nota mudou ou se o mês fiscal dela está fechado (mes_fechado). Exige 033.19.' */
	tributos.recalcular(req, res);
});
router.put('/:id/tributos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Grava os tributos digitados. Corpo: { versao, itens: [{ item, <campo>: valor, ibscbs }] } ou, na nota de complemento, { versao, totais }; com simular: true, devolve o antes e depois sem gravar. Refaz os totais e o total da nota e, se ele mudar, as parcelas a receber sem recebimento, boleto ou remessa (senão 409 e nada é gravado). Contas a pagar não mudam (aviso). Nota de mês fiscal fechado: 409 (mes_fechado). Exige 033.19.' */
	tributos.alterar(req, res);
});

router.get('/:id/espelho/tributos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Tributos do faturamento ESPELHO (cad_nf_espelho, mvto_produtos_espelho, mvto_tributos_espelho), só para leitura. Nota não sincronizada no espelho: 404. Exige 033.35.' */
	documentos.tributosEspelho(req, res);
});

/* Alteração dos tributos da nota no espelho fiscal: as mesmas rotas de /tributos sobre cad_nf_espelho e mvto_*_espelho */
router.get('/:id/espelho/tributos/edicao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'A cópia da nota no espelho fiscal para a tela Alterar tributos do espelho: editavel, catalogo, totais, itens, versao e avisos (SPED Fiscal do mês já gerado). NF-e própria autorizada ou denegada: só PIS, COFINS e, nas entradas, os créditos. Nota cancelada ou de mês fiscal fechado: nada, com o motivo. Sem IBS/CBS. Nota fora do espelho ou de empresa não liberada: 404. Exige 033.35.' */
	tributos.espelho.edicao(req, res);
});
router.post('/:id/espelho/tributos/calcular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Bases e valores dos itens do espelho com o CST e as alíquotas digitados, sem gravar. Corpo: { itens: [{ item, cst, aliq_icms, ... }] }. Exige 033.35.' */
	tributos.espelho.calcular(req, res);
});
router.post('/:id/espelho/tributos/recalcular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Recalcula a nota do espelho pelas regras fiscais (inclusive os itens digitados). Corpo: { versao, gravar, confirmar_sped }. Sem gravar, devolve só o antes e depois. Gravar exige também a 382.04 e, com o SPED Fiscal do mês já gerado, responde 409 (sped_gerado) até vir confirmar_sped. Mês fiscal fechado: 409 (mes_fechado). Exige 033.35.' */
	tributos.espelho.recalcular(req, res);
});
router.put('/:id/espelho/tributos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Grava os tributos digitados na cópia da nota no espelho fiscal; o faturamento e as parcelas não mudam. Corpo: { versao, itens: [{ item, <campo>: valor }] } ou, na nota de complemento, { versao, totais }; com simular: true, só o antes e depois. 409 se a nota mudou ou, até vir confirmar_sped, se o SPED Fiscal do mês já foi gerado (sped_gerado). Mês fiscal fechado: 409 (mes_fechado). Exige 033.35.' */
	tributos.espelho.alterar(req, res);
});

module.exports = router;
