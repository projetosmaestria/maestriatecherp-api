const empresas = require('./empresa_cnpj');

/*
 * Prefixo e IP de várias empresas pela Xkey (empresa_cnpj.localizar), uma consulta por vez. O limite de consultas da Xkey é por
 * IP e dividido com o login de todas as empresas: quem lê muitas de uma vez (monitor da CBS, painel do escritório contábil) usa
 * esta mesma fila. A que veio do cache não espera o intervalo.
 */

let espacoMs = 1200;
let fila = Promise.resolve();
const esperar = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

function localizar(cnpj) {
	const vez = fila.then(async () => {
		const inicio = Date.now();
		try {
			return await empresas.localizar(cnpj);
		} finally {
			if (Date.now() - inicio > 30) await esperar(espacoMs);
		}
	});
	fila = vez.catch(() => {});
	return vez;
}

function configurar({ espacoXkeyMs, limpar } = {}) {
	if (espacoXkeyMs !== undefined) espacoMs = espacoXkeyMs;
	if (limpar) fila = Promise.resolve();
}

module.exports = { localizar, configurar };
