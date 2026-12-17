var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/financeiro/cobranca_bancaria');

/*
 * Cobrança registrada pelo SAX Web (motor único de cobrança; etapa 1: Sicoob pela API v3). Regras em
 * services/financeiro/cobranca_bancaria. Permissões: 113.01 Acessar, 113.03 Registrar no banco, 113.04 Alterar e
 * prorrogar no banco, 113.05 Configurar o convênio, 102.34 Baixar boleto no banco, 101.01 consultar o convênio.
 * O webhook é público (o banco não manda o token da API): a chave secreta da URL identifica o convênio.
 */

router.get('/convenio/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Convênio de cobrança registrada do tipo de recebimento (sem credenciais: só titular, documento e validade do certificado), com sugestões do desktop (código do beneficiário, conta corrente) e o endereço do aviso de pagamento. Exige 101.01.` */
	c.convenio(req, res);
});

router.put('/convenio/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Grava o convênio: <code>{ banco, ambiente (P|T), numero_cliente, modalidade, conta_corrente, registro (A automático | M manual), registrar_a_partir_de, pix (S|N), enviar_pdf, quem_nosso_numero (B banco | C SAX Web), proximo_nosso_numero, certificado_origem (P próprio | D o da empresa no MD-e), client_id (só ao trocar), certificado: { arquivo (base64 do .pfx), senha } (só ao trocar), ativo (S|N) }</code>. Ativar marca tip_rece.COBRANCA_SAXWEB = 'S' (o desktop deixa de gerar boleto novo, remessa e registro por API desse tipo). 422 com a lista de problemas. Exige 113.05.` */
	c.salvarConvenio(req, res);
});

router.post('/convenio/:tipo/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Testa a conexão com o banco: autenticação (client_id + certificado), faixa de nosso número do contrato e aviso de pagamento. Exige 113.05.` */
	c.testar(req, res);
});

router.post('/convenio/:tipo/webhook', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Cadastra (ou atualiza/reativa) no banco o aviso de pagamento (webhook) com o endereço público da API. Exige 113.05.` */
	c.webhook(req, res);
});

router.get('/convenio/:tipo/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Boletos por situação, comandos ao banco por situação e as últimas ocorrências do banco no convênio. Exige 101.01.` */
	c.resumo(req, res);
});

router.post('/rotina', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Roda agora a varredura (registro automático, alterações e baixas a comunicar) e a fila de comandos; com <code>{ conferir: true }</code>, também a conferência das movimentações do banco. Com <code>{ conferir: true, tipo: 36, desde: "2026-11-10" }</code>, a conferência desse tipo de recebimento recomeça na data informada (até 31 dias para trás; 422 se inválida). Exige 113.05.` */
	c.rotina(req, res);
});

router.get('/situacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Situação no banco dos boletos do SAX Web de vários títulos: <code>?codigos=1,2,3</code> (até 500). PENDENTE, REGISTRADO, REJEITADO, LIQUIDADO ou BAIXADO, com a mensagem do banco e o comando pendente.` */
	c.situacoes(req, res);
});

router.post('/registrar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Registra no banco os boletos dos títulos: <code>{ titulos: [codigos] }</code> (até 500). Devolve o resultado de cada um (enviado, já registrado, pagador incompleto...). Exige 113.03.` */
	c.registrar(req, res);
});

router.get('/titulo/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Histórico do título no banco: boletos, comandos enviados e ocorrências (liquidação, baixa). Exige 113.01.` */
	c.historico(req, res);
});

router.get('/titulo/:codigo/banco', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Diagnóstico (só leitura): consulta no banco o boleto do título (pelo id do banco gravado no título ou pelo nosso número) e devolve a situação no banco, a resposta do banco sem os dados do pagador e o que a conferência faria com ela (liquidação, baixa ou nada). Não grava nada. Exige 113.01.` */
	c.consultarNoBanco(req, res);
});

router.get('/titulo/:codigo/segunda_via', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `PDF do boleto emitido pelo banco (2ª via). Exige 113.01.` */
	c.segundaVia(req, res);
});

router.post('/titulo/:codigo/prorrogar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Prorroga o vencimento: grava o novo vencimento no título e manda a alteração ao banco. <code>{ vencimento: 'AAAA-MM-DD' }</code>. Exige 113.04.` */
	c.prorrogar(req, res);
});

router.post('/titulo/:codigo/baixar_banco', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Baixa só o boleto no banco (o título continua em aberto). Exige 102.34.` */
	c.baixarNoBanco(req, res);
});

router.get('/convenio/:tipo/remessa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Canal CNAB: comandos da fila (entradas, alterações, baixas) que entram na próxima remessa do tipo de recebimento e o número da próxima remessa. Exige 113.01.` */
	c.pendentesRemessa(req, res);
});

router.post('/convenio/:tipo/remessa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Gera a remessa (CNAB 240 ou CNAB 400, conforme o canal do convênio) com os comandos da fila (número = sequência de remessa do tipo de recebimento, a mesma do desktop). Devolve { id, nsa, nome, titulos, registros, valor, ignorados }. Exige 113.03.` */
	c.gerarRemessa(req, res);
});

router.get('/remessa/:id/arquivo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Arquivo da remessa (texto, latin1) para enviar ao banco; a primeira vez marca a remessa como baixada. Exige 113.03.` */
	c.arquivoRemessa(req, res);
});

router.post('/remessa/:id/descartar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Descarta a remessa não enviada: os comandos voltam para a fila (409 se o banco já devolveu ocorrências dela). <code>{ motivo }</code>. Exige 113.03.` */
	c.descartarRemessa(req, res);
});

router.post('/retorno', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Importa o retorno (CNAB 240 ou CNAB 400, reconhecido pelo arquivo): <code>{ conteudo (texto do arquivo), nome, tipo (opcional; obrigatório quando mais de um tipo usa o mesmo banco e beneficiário — 422 com escolher_tipo) }</code>. 409 se o arquivo já foi importado. Baixa os títulos pagos pelo serviço único de baixa. Exige 145.01.` */
	c.importarRetorno(req, res);
});

router.get('/retorno/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Ocorrências de um retorno importado e o que aconteceu em cada uma. Exige 145.01.` */
	c.detalheRetorno(req, res);
});

router.post('/webhook/:chave', (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = `Aviso de pagamento do banco (público; a chave secreta da URL identifica o convênio). Responde 200 na hora; a baixa vem pela conferência das movimentações, antecipada pelo aviso.` */
	c.receberWebhook(req, res);
});

router.get('/webhook/:chave', (req, res) => {
	// Validação do endereço pelo banco (alguns bancos chamam com GET antes de aceitar a URL)
	/* #swagger.ignore = true */
	res.status(200).json({ ok: true });
});

module.exports = router;
