var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/financeiro/pagamento_remessa');

/*
 * Financeiro > Pagamentos > Pagamentos por remessa (arquivo CNAB 240 no Sicredi, API no Sicoob). Permissão 1024 (01 Consultar, 02 Gerar
 * remessa, 03 Liberar e baixar o arquivo, 04 Importar retorno, 05 Cancelar envio ao banco, 06 Configurar convênios).
 * Rotas fixas antes de /:id.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Remessas de pagamento: <code>?texto=&situacao=G|L|E|R|D|todas&tipo=I|C&convenio=&gerada_de=&gerada_ate=&avancado=&colunas=&ordem=&offset=&limit=&somente_total=1</code>. Sem situacao, as descartadas ficam de fora. Exige 1024.01.` */
	c.listar(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Catálogo do filtro avançado da listagem de remessas.` */
	c.filtros(req, res);
});

router.get('/titulos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Títulos a pagar em aberto dos tipos de pagamento ligados aos convênios: <code>?situacao=enviar|prontos|pendentes|enviados|todos&convenio=&texto=&vencimento_de=&vencimento_ate=&offset=&limit=</code>. Cada um com a forma (BOLETO, PIX, TED, CREDITO), a data de pagamento, o valor e as pendências que impedem o envio. Exige 1024.01.` */
	c.titulos(req, res);
});

router.get('/situacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Situação no banco de vários títulos a pagar (selo da listagem de Pagamentos): <code>?codigos=1,2,3</code> (até 500). NE não enviado, RE enviado, AG agendado, PG pago, ER recusado, CA cancelado. Título que nunca foi à remessa não aparece.` */
	c.situacoes(req, res);
});

router.post('/gerar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Gera a remessa de um convênio (no canal API que libera ao gerar, já envia ao banco e devolve <code>envio</code>): { convenio, codigos? (títulos escolhidos: todos têm de estar prontos, senão 422 com as pendências), pagar_hoje? (inclui vencidos com pagamento hoje) }. Sem codigos, leva todos os prontos. Exige 1024.02.` */
	c.gerar(req, res);
});

router.post('/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Cancela pagamentos já enviados ao banco: { codigos: [títulos] }. Canal por arquivo: gera a remessa de cancelamento (999). Canal API: cancela na hora o que está na fila e o boleto ou a TED agendados (<code>cancelados</code>, <code>erros_api</code>); PIX e transferência já enviados não têm cancelamento. Título em remessa ainda não enviada: 409 (descarte a remessa). Exige 1024.05.` */
	c.cancelar(req, res);
});

router.post('/retorno', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Importa o retorno do banco: { conteudo (texto do .RET), nome }. Agendados, pagos (baixa automática na conta do convênio), recusados e cancelados. O mesmo arquivo não é processado duas vezes (409). Exige 1024.04.` */
	c.retorno(req, res);
});

router.get('/retornos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Retornos importados: <code>?convenio=&limit=</code>. Exige 1024.01.` */
	c.retornos(req, res);
});

router.post('/rotina', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Roda agora a rotina diária: remessa dos títulos prontos de cada convênio, cancelamento dos alterados depois do envio e avisos de pendência. Exige 1024.02.` */
	c.rotina(req, res);
});

router.get('/convenios', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Convênios de pagamento (conta, código, NSA, liberação, horário de corte, canal e tipos de pagamento). Exige 1024.01.` */
	c.convenios(req, res);
});

router.post('/convenios', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Novo convênio: { conta_id, convenio, nsa?, liberacao (M|A), horario_corte (HH:MM), canal (IB|VAN no Sicredi, API no Sicoob), versao_arquivo, versao_lote, finalidade_ted, ativo, tipos: [códigos de tipo de pagamento] }. No canal API, também: ambiente (PRODUCAO|TESTES), client_id, a1_origem (PROPRIO|COBRANCA|EMPRESA), a1_arquivo (.pfx em base64) e a1_senha, gravados cifrados e nunca devolvidos. Exige 1024.06.` */
	c.salvarConvenio(req, res);
});

router.put('/convenios/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	c.salvarConvenio(req, res);
});

router.delete('/convenios/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Exclui o convênio sem remessas (com remessas: 409, inative). Exige 1024.06.` */
	c.excluirConvenio(req, res);
});

router.post('/convenios/:id/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Testa a conexão do convênio do canal API: autentica em cada API de pagamento do banco, sem movimentar nada. Devolve { ok, apis: [{ api, nome, ok, mensagem }] }. Exige 1024.06.` */
	c.testarConvenio(req, res);
});

router.post('/item/:id/conferir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Pagamento enviado pela API que ficou sem resposta do banco (<code>Conferir no banco</code>), conferido no extrato: { pago (S|N), data (quando pago) }. S dá baixa no título; N devolve o título para envio. Exige 1024.04.` */
	c.conferir(req, res);
});

router.get('/feriados', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Feriados bancários locais (os nacionais são calculados). Exige 1024.01.` */
	c.feriados(req, res);
});

router.post('/feriados', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `{ data, descricao, filial (0 = todas) }. Exige 1024.06.` */
	c.salvarFeriado(req, res);
});

router.put('/feriados/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	c.salvarFeriado(req, res);
});

router.delete('/feriados/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	c.excluirFeriado(req, res);
});

router.get('/titulo/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Boleto, situação no banco e envios de um título a pagar. Exige 115.01.` */
	c.titulo(req, res);
});

router.put('/titulo/:id/boleto', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Grava o boleto do título: { linha (linha digitável de 47 ou código de barras de 44 dígitos; vazio limpa), beneficiario_doc?, beneficiario_nome? }. Confere os dígitos; devolve avisos quando o valor ou o vencimento diferem do título. 409 com o título já enviado ao banco. Exige 115.03.` */
	c.salvarBoleto(req, res);
});

router.get('/fornecedor/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Dados de pagamento do fornecedor (chave PIX e o tipo, banco, agência, conta, tipo de conta, titular).` */
	c.fornecedor(req, res);
});

router.put('/fornecedor/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `{ pix_tipo (TELEFONE|EMAIL|CPF_CNPJ|ALEATORIA), tipo_conta (CC|PG|PP), documento_titular, chave_pix? (só para conferir com o tipo) }. Exige 002.03.` */
	c.salvarFornecedor(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Remessa com os pagamentos (forma, favorecido, data, valor, situação, ocorrências e autenticação do banco). Exige 1024.01.` */
	c.ler(req, res);
});

router.post('/:id/liberar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Libera o lote (remessa aguardando liberação); no canal API, já envia ao banco o que pode ir hoje e devolve <code>envio</code> com o resultado. 409 se algum título mudou depois de gerada. Exige 1024.03.` */
	c.liberar(req, res);
});

router.post('/:id/enviar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Canal API: envia agora ao banco o que está liberado na remessa e ainda não foi. PIX e transferência entre contas só no dia do pagamento; boleto e TED são agendados. Exige 1024.03.` */
	c.enviar(req, res);
});

router.post('/:id/consultar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Canal API: consulta no banco a situação dos pagamentos da remessa (agendado, pago com baixa automática, recusado, aguardando assinatura). Exige 1024.04.` */
	c.consultar(req, res);
});

router.get('/:id/arquivo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Arquivo .REM para enviar ao banco (Internet Banking). A primeira baixa marca a remessa como enviada. <code>?formato=json</code> devolve { nome, conteudo }. Exige 1024.03.` */
	c.arquivo(req, res);
});

router.post('/:id/descartar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Descarta a remessa ainda não enviada (só a mais recente do convênio): os títulos voltam a "não enviado". { motivo? }. Exige 1024.02.` */
	c.descartar(req, res);
});

module.exports = router;
