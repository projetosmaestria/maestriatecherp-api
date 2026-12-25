const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const sysnf = require('../../controllers/fiscal/sysnf');
const nfse = require('../../controllers/fiscal/sysnf_nfse');
const notas = require('../../controllers/fiscal/sysnf_nfe');
const documento = require('../../controllers/fiscal/sysnf_documento');
const sefaz = require('../../controllers/fiscal/sysnf_sefaz');
const dce = require('../../controllers/fiscal/sysnf_dce');

/* Fiscal > Integração SysNF (NFS-e, NFC-e e NF-e). Configuração e cadastro do emitente: só supervisor ou acesso restrito. */

router.get('/configuracao/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Configuração do SysNF da empresa, sem os tokens: { url, usa_sysnf, possui_token_aplicacao (configurado no .env do servidor ou não), possui_token_emitente (cadastrado ou não), tipos, documentos, ambiente_dce (homologacao ou producao) }. Supervisor ou acesso restrito.' */
	sysnf.configuracao(req, res);
});
router.put('/configuracao/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = '{ url, token_emitente, tipos, ambiente_dce } (campo não enviado não muda; texto vazio apaga; tipos: lista ou texto &quot;nfse,nfce,nfe,cte,mdfe,dce&quot;; ambiente_dce: homologacao ou producao). A url precisa ser https. Os tokens nunca voltam. 422 com a mensagem. Supervisor ou acesso restrito.' */
	sysnf.gravarConfiguracao(req, res);
});
router.get('/emitentes/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Situação da empresa como emitente no SysNF (certificado, documentos habilitados e contagem de notas), sem segredos.' */
	sysnf.situacaoEmitente(req, res);
});
router.post('/emitentes/:filial/cadastrar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = `Cadastra a empresa como emitente no SysNF: { certificado_base64, senha, ambiente: homologacao (padrão) | producao, confirmar_producao: true (obrigatório em produção), csc: { id, token }, trocar_token }.
	   Passos: certificado, cadastro fiscal (CRT e endereço da empresa), provedor da NFS-e, ambiente e documentos habilitados, e o token do emitente (gravado em empresas.SYSNF_TOKEN_EMITENTE; só gerado de novo com trocar_token). Reexecutável. Supervisor ou acesso restrito.` */
	sysnf.cadastrarEmitente(req, res);
});

/* NFS-e: :id é o código do faturamento (cad_nf), codificado como nas rotas de /faturamentos. Permissão 033.20. */

router.get('/nfse/:id/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Confere o faturamento para a NFS-e SEM enviar nada ao SysNF e sem reservar número: { pronto, erros, ambiente, numero_rps, dps } com o corpo da DPS que seria enviado.' */
	nfse.previa(req, res);
});
router.post('/nfse/:id/emitir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = `Emite a NFS-e do faturamento pelo SysNF (201 com { situacao: 'A', numero_nfse, numero_rps, chave_acesso, codigo_verificacao, link_consulta, ambiente }).
	   O faturamento é travado e o RPS (param_nfse.ULT_RPS + 1) reservado antes do envio. 409: já emitida, em andamento ou pendente; 422: cadastro incompleto ou rejeitada (situacao R); 504: sem resposta conclusiva (situacao P — use /consultar, nunca emita de novo); 503: SYSNF_LIBERADO não ativo no servidor.` */
	nfse.emitir(req, res);
});
router.post('/nfse/:id/consultar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Consulta a NFS-e no provedor (por chave, número da NFS-e ou RPS) e atualiza o faturamento: autorizada completa os dados (inclusive nota pendente), cancelada marca C, rejeitada libera nova emissão. Devolve { situacao, situacao_sysnf, mensagem, atualizado, numero_nfse, chave_acesso, ... }.' */
	nfse.consultar(req, res);
});
router.post('/nfse/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Cancela a NFS-e autorizada: { motivo: 1 erro na emissão (padrão) | 2 serviço não prestado | 9 outros, justificativa: 15 a 255 caracteres }. Só marca a NFS-e como cancelada (SITUACAO_NFSE = C), como o desktop.' */
	nfse.cancelar(req, res);
});
router.get('/nfse/:id/danfse', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'DANFSE em PDF da NFS-e autorizada. ?origem=local (padrão, gerado pelo SysNF) | adn (oficial do portal) | auto.' */
	nfse.danfse(req, res);
});

/* NFC-e: :id é o código do faturamento (cad_nf), codificado como nas rotas de /faturamentos. Permissão 033.20. */

router.get('/nfce/:id/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Confere o faturamento para a NFC-e SEM enviar nada ao SysNF e sem travar o faturamento: { pronto, erros, ambiente, numero, serie, totais, corpo } com o corpo que seria enviado.' */
	notas.nfce.previa(req, res);
});
router.post('/nfce/:id/emitir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = `Emite a NFC-e do faturamento pelo SysNF (201 com { situacao: 'A', numero, serie, chave_acesso, protocolo, ambiente, xml_gravado }).
	   O faturamento é travado (SITUACAO_NFE = T) antes do envio. 409: já emitida, em andamento, pendente ou ambiente do SysNF diferente do param_nfe; 422: cadastro incompleto ou rejeitada (situacao R); 504: sem resposta conclusiva (situacao P — use /consultar, nunca emita de novo).` */
	notas.nfce.emitir(req, res);
});
router.post('/nfce/:id/consultar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Consulta a NFC-e na SEFAZ e atualiza o faturamento: autorizada completa os dados (inclusive nota pendente), cancelada marca C, denegada D e chave desconhecida da SEFAZ (cStat 217) libera nova emissão. Corpo opcional { chave_acesso } (44 dígitos) quando o faturamento ficou sem a chave.' */
	notas.nfce.consultar(req, res);
});
router.post('/nfce/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Cancela a NFC-e autorizada (evento 110111): { justificativa: 15 a 255 caracteres }. Só marca a nota como cancelada; estorno de estoque e financeiro não faz parte desta rota.' */
	notas.nfce.cancelar(req, res);
});
router.get('/nfce/:id/pdf', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'DANFCE (cupom térmico 80 mm) em PDF da NFC-e autorizada ou cancelada.' */
	notas.nfce.pdf(req, res);
});
router.get('/nfce/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'XML da NFC-e autorizada ou cancelada (o guardado em xml_fatur ou, na falta, o do SysNF).' */
	notas.nfce.xml(req, res);
});

/* NF-e: :id é o código do faturamento (cad_nf), codificado como nas rotas de /faturamentos. Permissão 033.20. */

router.get('/nfe/:id/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Confere o faturamento para a NF-e SEM enviar nada ao SysNF e sem travar o faturamento: { pronto, erros, ambiente, numero, serie, totais, corpo } com o corpo que seria enviado.' */
	notas.nfe.previa(req, res);
});
router.post('/nfe/:id/emitir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = `Emite a NF-e do faturamento pelo SysNF (201 com { situacao: 'A', numero, serie, chave_acesso, protocolo, ambiente, xml_gravado }).
	   O faturamento é travado (SITUACAO_NFE = T) antes do envio. 409: já emitida, em andamento, pendente ou ambiente do SysNF diferente do param_nfe; 422: cadastro incompleto ou rejeitada (situacao R); 504: sem resposta conclusiva (situacao P — use /consultar, nunca emita de novo).` */
	notas.nfe.emitir(req, res);
});
router.post('/nfe/:id/consultar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Consulta a NF-e na SEFAZ e atualiza o faturamento: autorizada completa os dados (inclusive nota pendente), cancelada marca C, denegada D e chave desconhecida da SEFAZ (cStat 217) libera nova emissão. Corpo opcional { chave_acesso } (44 dígitos) quando o faturamento ficou sem a chave.' */
	notas.nfe.consultar(req, res);
});
router.post('/nfe/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Cancela a NF-e autorizada (evento 110111): { justificativa: 15 a 255 caracteres }. Só marca a nota como cancelada; estorno de estoque e financeiro não faz parte desta rota.' */
	notas.nfe.cancelar(req, res);
});
router.post('/nfe/:id/cce', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'Carta de correção da NF-e autorizada (evento 110110): { correcao: 15 a 1000 caracteres }. 201 com { sequencia, protocolo }. A sequência (1 a 20) é controlada pelo SysNF. Não corrige valores, destinatário nem datas.' */
	notas.nfe.corrigir(req, res);
});
router.get('/nfe/:id/pdf', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'DANFE em PDF (?formato=retrato|paisagem&canhoto=0|1) da NF-e autorizada ou cancelada.' */
	notas.nfe.pdf(req, res);
});
router.get('/nfe/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.description = 'XML da NF-e autorizada ou cancelada (o guardado em xml_fatur ou, na falta, o do SysNF).' */
	notas.nfe.xml(req, res);
});

/* DC-e (declaração de conteúdo eletrônica): :id é o código do faturamento (cad_nf), codificado como nas rotas de /faturamentos. Permissão 033.20. */

router.get('/dce/:id/situacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Situação da DC-e do faturamento, sem consultar a SEFAZ: { codigo, filial, numero_nf, habilitada, aviso, situacao (N não transmitida, P pendente, A autorizada, R rejeitada, C cancelada), situacao_texto, chave_acesso, protocolo, ambiente, autorizada_em, cancelada_em, protocolo_cancelamento, motivo, acoes: { transmitir, consultar, imprimir, xml, cancelar } }.
	   Exige 033.20 (403); faturamento que o usuário não enxerga: 404.` */
	dce.situacao(req, res);
});
router.get('/dce/:id/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = 'Confere o faturamento para a DC-e SEM enviar nada: { pronto, pendencias, avisos, ambiente, numero, serie, destinatario, itens: [{ descricao, quantidade, total }], total }.' */
	dce.previa(req, res);
});
router.post('/dce/:id/emitir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Transmite a DC-e do faturamento como emissor próprio (201 com { situacao: 'A', chave_acesso, protocolo, ambiente, xml_gravado }). Só saída, de série própria e não cancelada; envio pelos Correios.
	   409: já autorizada, cancelada, pendente ou empresa sem DC-e; 422: cadastro incompleto ou rejeitada (situacao R); 504: sem resposta conclusiva (situacao P: use /consultar, nunca transmita de novo).` */
	dce.emitir(req, res);
});
router.post('/dce/:id/consultar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = 'Consulta a DC-e na SEFAZ e acerta a situação: { situacao, situacao_sefaz, atualizado, mensagem, chave_acesso, protocolo, cstat, motivo }. DC-e transmitida pelo SAX desktop: 404 (fora_do_sysnf).' */
	dce.consultar(req, res);
});
router.post('/dce/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = 'Cancela a DC-e autorizada, até 24 horas depois da autorização: { justificativa: 15 a 255 caracteres }. Só o documento: o faturamento não muda. 504 = sem resposta conclusiva, repetir é seguro.' */
	dce.cancelar(req, res);
});
router.get('/dce/:id/pdf', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = 'DACE (documento auxiliar) em PDF da DC-e autorizada ou cancelada, inclusive a transmitida pelo SAX desktop.' */
	dce.dace(req, res);
});
router.get('/dce/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = 'XML (dceProc) da DC-e autorizada ou cancelada.' */
	dce.xml(req, res);
});

router.get('/sefaz/situacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Situação do serviço da SEFAZ (no ar ou parado) para a NF-e e a NFC-e de uma empresa, consultada pelo SysNF. Só consulta: não emite nem grava nada.
	   Devolve { filial, empresa, uf, usa_sysnf, mensagem, documentos: [{ tipo, nome, situacao, situacao_texto, mensagem, cstat, motivo, ambiente, autorizador, previsao_retorno, observacao, consultado_em }], empresas }.
	   situacao: operando, paralisada, recusada, sem_resposta ou nao_consultada. A resposta da SEFAZ vale por 1 minuto. Empresa sem o SysNF volta com usa_sysnf false. Exige 033.20 (403); empresa não liberada: 404.`
	   #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (sem ela, a primeira liberada que usa o SysNF)' } */
	sefaz.situacao(req, res);
});
router.get('/faturamento/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Integração SysNF']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = 'Situação fiscal de um faturamento para a tela dele: { codigo, filial, tipo (nfe, nfce ou nfse; nulo se não é documento fiscal), nome, usa_sysnf (a empresa emite esse documento pelo SysNF), situacao (N, T, R, P, A, D, C), numero, chave_acesso, protocolo, ambiente, motivo }. Só leitura; 404 se o faturamento não existe ou a empresa não está liberada.' */
	documento.documento(req, res);
});

module.exports = router;
