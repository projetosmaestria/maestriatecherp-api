/*
 * Agenda > Google Agenda (etapa 2): seguranca.js (configuração, criptografia, state do OAuth), cliente.js (chamadas
 * ao Google), regras.js (sem banco nem rede), servico.js (contas e sincronização) e cron.js (a cada 5 minutos).
 */
module.exports = {
	seguranca: require('./seguranca'),
	cliente: require('./cliente'),
	regras: require('./regras'),
	servico: require('./servico'),
	cron: require('./cron'),
};
