/*
 * Documentos fiscais recebidos (Manifesto do Destinatário e Distribuição DF-e de NF-e e CT-e) — SAX Web.
 * Decisões e etapas: docs/manifesto_destinatario/. Permissão 1043 (aceita 033.20 e 485.01 para consultar).
 *
 *   constantes.js     endereços da SEFAZ (trocáveis por variável de ambiente), eventos, situações e prazos
 *   certificado.js    leitura do A1 (.pfx) e certificado fictício para testes/demo
 *   cofre.js          cifra do .pfx e da senha (DFE_CHAVE_CRIPTOGRAFIA)
 *   soap.js           mensagens SOAP e leitura das respostas
 *   evento.js         eventos da manifestação e do tomador do CT-e, assinados (XMLDSig)
 *   cliente.js        HTTPS com TLS mútuo + trava DFE_LIBERADO + log
 *   log.js            ${DB_PREFIX}_xlog.log_dfe (30 dias)
 *   regras.js         espera/bloqueio da NT 2014.002, prazos e o que cada situação permite (puras)
 *   documentos.js     docZip → registro (puras)
 *   configuracao.js   dfe_configuracao + NSU de param_nfe/param_cte, quem processa, certificado, trava
 *   distribuicao.js   consulta por NSU, gravação, XML completo pela chave
 *   manifestacao.js   envio dos eventos
 *   consulta.js       listagem, prévia, XML e DANFE
 *   catalogo.js       colunas e filtro avançado
 *   avisos.js         sino: prazos e vencimento do certificado
 *   cron.js           rotinas (DFE_AGENDADO=S)
 */
module.exports = {
	constantes: require('./constantes'),
	certificado: require('./certificado'),
	configuracao: require('./configuracao'),
	distribuicao: require('./distribuicao'),
	manifestacao: require('./manifestacao'),
	consulta: require('./consulta'),
	catalogo: require('./catalogo'),
	regras: require('./regras'),
	avisos: require('./avisos'),
	cron: require('./cron'),
};
