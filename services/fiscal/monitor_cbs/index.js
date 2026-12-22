/* Monitor interno da CBS para a equipe da Xkey (docs/fiscal/monitor_cbs.md). */
module.exports = {
	regras: require('./regras'), leitura: require('./leitura'), monitor: require('./monitor'), acesso: require('./acesso'),
	exportacao: require('./exportacao'), email: require('./email'), cron: require('./cron'),
};
