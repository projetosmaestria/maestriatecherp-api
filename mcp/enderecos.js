/*
 * Endereços do servidor MCP, no .env: MCP_URL_PUBLICA (esta API vista pela internet) e MCP_URL_SAXWEB (o SAX Web).
 * Sem banco, para as telas que só mostram o endereço (controllers/parametro/parametros_sistema.js).
 */

/** Endereço https (ou http neste computador), sem barra no fim; null se não servir. */
function endereco(valor, { comCaminho }) {
	try {
		const u = new URL(String(valor || '').trim());
		const local = ['localhost', '127.0.0.1'].includes(u.hostname);
		if ((u.protocol !== 'https:' && !(local && u.protocol === 'http:')) || u.search || u.hash || u.username) return null;
		if (!comCaminho && u.pathname !== '/') return null;
		return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
	} catch (e) { return null; }
}

const api = () => endereco(process.env.MCP_URL_PUBLICA, { comCaminho: false });
const saxweb = () => endereco(process.env.MCP_URL_SAXWEB, { comCaminho: true });
const recurso = () => `${api()}/mcp`;
const ligado = () => process.env.MCP_LIGADO === 'S' && !!api() && !!saxweb();

module.exports = { api, saxweb, recurso, ligado };
