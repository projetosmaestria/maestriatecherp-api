const bancoEmpresa = require('../../../utils/banco_empresa');
const { b, T, n, semTabela, semColuna } = require('./comum');

/*
 * Tipos de recebimento com a cobrança feita pelo SAX Web (tip_rece.COBRANCA_SAXWEB = 'S'), em cache curto por empresa.
 * Usado pela baixa de recebimentos para liberar a baixa manual dos boletos do SAX Web (o motor comunica a baixa ao
 * banco) e manter o bloqueio dos registrados pelo desktop. Sem o script aplicado, a lista é vazia.
 */
const VALIDADE_MS = 60000;
const porEmpresa = bancoEmpresa.porEmpresa(() => ({ ate: 0, tipos: new Set() }));
const semEmpresa = { ate: 0, tipos: new Set() };
// Fora de uma requisição/rotina (ex.: testes), sem empresa definida: cache único
const cache = () => { try { return porEmpresa(); } catch (e) { return semEmpresa; } };

async function doSaxWeb(t = null) {
	const c = cache();
	if (c.ate > Date.now()) return c.tipos;
	try {
		const linhas = await b.consultar(`SELECT CODIGO AS codigo FROM ${T.tipo()} WHERE COBRANCA_SAXWEB = 'S'`, {}, t);
		c.tipos = new Set(linhas.map((l) => n(l.codigo)));
	} catch (e) {
		if (!semTabela(e) && !semColuna(e)) throw e;
		c.tipos = new Set();
	}
	c.ate = Date.now() + VALIDADE_MS;
	return c.tipos;
}

/** Esquece o cache (depois de ativar/desativar um convênio). */
function limpar() { cache().ate = 0; }

module.exports = { doSaxWeb, limpar };
