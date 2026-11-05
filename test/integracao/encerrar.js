// globalTeardown: apaga os bancos itbaixa_* ao fim (mantém com INTEGRACAO_MANTER=1, para investigar uma falha) e
// termina o processo com o código do resultado (ver saida.js: o jest às vezes não termina sozinho com a API em processo).
require('./ambiente');
const estrutura = require('./banco/estrutura');

module.exports = async function encerrar() {
	if (process.env.INTEGRACAO_MANTER === '1') console.log('\nINTEGRACAO_MANTER=1: bancos de teste mantidos.');
	else await estrutura.apagar();
	const r = global.__INTEGRACAO_RESULTADO__;
	if (r) {
		const falhou = r.numFailedTests > 0 || r.numFailedTestSuites > 0 || r.numRuntimeErrorTestSuites > 0 || !r.success;
		process.exit(falhou ? 1 : 0);
	}
};
