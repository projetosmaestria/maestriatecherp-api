const acesso = require('./acesso');
const bancoEmpresa = require('../utils/banco_empresa');

/*
 * Assistentes de IA que podem se conectar (docs/mcp/decisoes.md): só Claude e ChatGPT, pelos endereços de retorno deles.
 * O código da autorização só é entregue num destes endereços: um site falso que peça autorização não recebe nada.
 *
 * O assistente se identifica (client_id) pelo endereço do documento dele, no próprio domínio, ou pelo registro em
 * POST /mcp/oauth/registrar. O documento não é baixado: o que vale são os endereços fixos daqui.
 */
const ASSISTENTES = {
	CLAUDE: { nome: 'Claude', empresa: 'Anthropic', dominios: ['claude.ai', 'claude.com'], retorno: /^https:\/\/claude\.(ai|com)\/api\/mcp\/auth_callback$/ },
	CHATGPT: {
		nome: 'ChatGPT', empresa: 'OpenAI', dominios: ['chatgpt.com', 'openai.com'],
		retorno: /^https:\/\/chatgpt\.com\/(connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]{1,128})$/,
	},
	// Programa de teste neste computador: só no demo (banco único) e com MCP_CLIENTE_TESTE=S
	TESTE: { nome: 'Cliente de teste', empresa: 'este computador', dominios: [], retorno: /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}\/[A-Za-z0-9/_-]*$/ },
};

const liberado = (chave) => chave !== 'TESTE' || (process.env.MCP_CLIENTE_TESTE === 'S' && !bancoEmpresa.multiEmpresa());

/** Assistente dono do endereço de retorno, ou null. */
function doRetorno(retorno) {
	const achado = Object.entries(ASSISTENTES).find(([chave, a]) => liberado(chave) && a.retorno.test(String(retorno || '')));
	return achado ? { chave: achado[0], nome: achado[1].nome, empresa: achado[1].empresa, dominios: achado[1].dominios } : null;
}

function doDominio(clienteId, dominios) {
	try {
		const u = new URL(clienteId);
		return u.protocol === 'https:' && !u.username && !u.port && dominios.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`));
	} catch (e) { return false; }
}

/** Assistente do pedido (client_id + endereço de retorno combinando), ou null. */
function identificar(clienteId, retorno) {
	const assistente = doRetorno(retorno);
	const id = String(clienteId || '');
	if (!assistente || !id || id.length > 2000) return null;
	if (id.startsWith('https://')) return doDominio(id, assistente.dominios) ? assistente : null;
	try { return acesso.lerCliente(id).includes(retorno) ? assistente : null; } catch (e) { return null; }
}

/** Nome para a tela. */
const nome = (chave) => (ASSISTENTES[chave] ? ASSISTENTES[chave].nome : String(chave || ''));

module.exports = { ASSISTENTES, doRetorno, identificar, nome };
