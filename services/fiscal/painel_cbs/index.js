/* Painel da CBS: semáforo por empresa e os alertas da CBS (docs/fiscal/painel_cbs.md). */
module.exports = {
	estrutura: require('./estrutura'), regras: require('./regras'), parametros: require('./parametros'), consulta: require('./consulta'),
	alertas: require('./alertas'), credencial: require('./credencial'), formatoNovo: require('./formato_novo'), email: require('./email'),
};
