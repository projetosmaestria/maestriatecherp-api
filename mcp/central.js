const { Readable } = require('stream');
const acesso = require('./acesso');
const enderecos = require('./enderecos');
const conexoes = require('./conexoes');
const oauth = require('./oauth');
const bancoEmpresa = require('../utils/banco_empresa');
const empresas = require('../services/geral/empresa_cnpj');

/*
 * Empresas com servidor próprio (url_node na Xkey): o assistente conecta sempre nesta API (a central), que repassa a troca
 * dos códigos e as consultas para a API do cliente (mcp/remoto.js), onde ficam o banco, a conexão, as permissões, o limite
 * e o registro. O cliente não configura nada do MCP: só precisa da versão e do script do banco.
 *
 * Nenhuma API confia na outra. O código e os acessos são assinados pela API do cliente, que os confere a cada chamada; a
 * central os guarda dentro de um acesso assinado por ela, só para saber para qual cliente repassar. O endereço vem sempre
 * do cadastro da Xkey, nunca do pedido.
 *
 * Usado pela tela de autorização (App\Controllers\Assistente do SAX Web), que fala com as duas APIs:
 *   POST /mcp/central/pedido     { pedido, cnpj }     confere o pedido e se a API do cliente atende
 *   POST /mcp/central/retorno    { pedido, codigo }   endereço de volta ao assistente (sem codigo: recusado)
 *   POST /mcp/central/situacao   { cnpj }             { endereco, falha } para as telas de configuração
 */
const PRAZO_CONSULTA_MS = 75000; // acima do prazo da própria consulta (cliente_api.js)
const PRAZO_CURTO_MS = 15000;

const MSG = {
	FORA: 'O servidor da empresa não respondeu. Confira se ele está ligado e tente de novo em instantes.',
	DESATUALIZADA: 'O servidor desta empresa precisa ser atualizado para usar os assistentes de IA. Fale com o suporte da MaestriaTech.',
};

/** API do cliente do CNPJ: { cnpj, url, tokenApi }, ou null quando a empresa é atendida por esta API. */
async function destino(cnpj) {
	if (!cnpj || !bancoEmpresa.multiEmpresa()) return null;
	let empresa;
	try {
		empresa = await empresas.localizar(cnpj);
	} catch (e) {
		// CNPJ inválido, não cadastrado ou de outro servidor
		if ([403, 404, 422].includes(e.status)) throw new acesso.ErroConexao(e.message);
		throw e;
	}
	return empresa.urlApi ? { cnpj: empresa.cnpj, url: `${empresa.urlApi.replace(/\/+$/, '')}/mcp/remoto`, tokenApi: empresa.tokenApi } : null;
}

const chamar = (d, caminho, { metodo = 'POST', corpo, headers = {}, prazo = PRAZO_CURTO_MS } = {}) => fetch(`${d.url}${caminho}`, {
	method: metodo, redirect: 'manual', signal: AbortSignal.timeout(prazo),
	headers: { accept: 'application/json', 'user-agent': 'MaestriaTech/1.0', 'ngrok-skip-browser-warning': '1', ...headers, ...(corpo === undefined ? {} : { 'content-type': 'application/json' }) },
	...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
});

/** Erro do servidor ou do túnel (o ngrok desligado responde 404 com este cabeçalho). */
const foraDoAr = (r) => r.status >= 500 || r.headers.has('ngrok-error-code');

/** Por que a API do cliente não atende o assistente, ou null. */
async function falhaDoCliente(d) {
	try {
		const r = await chamar(d, '', { metodo: 'GET' });
		// Sem o acesso, a versão certa responde 401; as anteriores não têm a rota
		if (r.status === 401) return null;
		return foraDoAr(r) ? MSG.FORA : MSG.DESATUALIZADA;
	} catch (e) { return MSG.FORA; }
}

/* ---------- troca de códigos ---------- */

const semResposta = (erro) => Object.assign(new Error(`API do cliente: ${erro}`), { status: 503 });

/** Repassa a troca do código ou a renovação e embrulha os acessos recebidos. */
async function trocar(d, corpo) {
	let r;
	let json;
	try {
		r = await chamar(d, '/token', { corpo });
		json = await r.json();
	} catch (e) { throw semResposta(e.message); }
	if (r.status === 400) throw new acesso.ErroConexao(json.error_description || 'Conexão inválida.');
	if (r.status !== 200 || !json.access_token || !json.refresh_token) throw semResposta(r.status);
	const validade = Math.min(Number(json.expires_in) || acesso.VALIDADE_CONEXAO, acesso.VALIDADE_CONEXAO);
	return { validade, conexao: acesso.emitirRemota('conexao', d.cnpj, json.access_token, validade), renovacao: acesso.emitirRemota('renovacao', d.cnpj, json.refresh_token) };
}

/** Avisa a API do cliente que o assistente se desconectou. */
const cancelar = (d, token) => chamar(d, '/cancelar', { corpo: { token } });

/* ---------- consultas ---------- */

/** Erro de uma consulta em andamento: vai como resposta da ferramenta, para o assistente contar à pessoa. */
function falhar(req, res, texto) {
	const { id, method } = req.body || {};
	if (method === 'tools/call' && id !== undefined) return void res.json({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: texto }] } });
	res.status(503).json({ message: texto });
}

/** Repassa a requisição do /mcp e devolve a resposta como veio. `recusar(mensagem)` responde o 401 desta API. */
async function repassar(req, res, { cnpj, token }, recusar) {
	let r;
	try {
		const d = await destino(cnpj);
		if (!d) return void recusar(conexoes.MSG.SERVIDOR_PROPRIO);
		const headers = { authorization: `Bearer ${token}`, accept: req.headers.accept || 'application/json, text/event-stream', ...(d.tokenApi ? { 'token-api-sax': d.tokenApi } : {}) };
		for (const [nome, valor] of Object.entries(req.headers)) if (nome.startsWith('mcp-') || nome === 'last-event-id') headers[nome] = valor;
		r = await chamar(d, '', { metodo: req.method, headers, prazo: PRAZO_CONSULTA_MS, corpo: req.method === 'POST' ? req.body : undefined });
	} catch (e) {
		if (e instanceof acesso.ErroConexao) return void recusar(e.message);
		console.error('[MCP] A API do cliente não respondeu:', cnpj, e && e.message);
		return void falhar(req, res, MSG.FORA);
	}
	if (r.status === 401) return void recusar(((await r.json().catch(() => null)) || {}).message);
	const tipo = r.headers.get('content-type') || '';
	if (foraDoAr(r)) return void falhar(req, res, MSG.FORA);
	if (r.status === 404 || /html/i.test(tipo)) return void falhar(req, res, MSG.DESATUALIZADA);
	res.status(r.status);
	if (tipo) res.set('Content-Type', tipo);
	r.headers.forEach((valor, nome) => { if (nome.startsWith('mcp-') || nome === 'cache-control' || nome === 'allow') res.set(nome, valor); });
	if (!r.body) return void res.end();
	const corpo = Readable.fromWeb(r.body);
	corpo.on('error', () => res.destroy());
	res.on('close', () => corpo.destroy());
	corpo.pipe(res);
}

/* ---------- tela de autorização ---------- */

const situacao = async (cnpj) => {
	const d = await destino(cnpj);
	return d ? falhaDoCliente(d) : null;
};

function montar(router, rota) {
	router.post('/mcp/central/pedido', rota(async (req, res) => {
		const { pedido, cnpj } = req.body || {};
		const p = oauth.lerPedido(pedido || {});
		if (p.erro || p.recusa) return void res.json({ erro: p.erro, recusa: p.recusa });
		res.json({ falha: await situacao(cnpj) });
	}));
	router.post('/mcp/central/retorno', rota(async (req, res) => {
		const { pedido, codigo } = req.body || {};
		const p = oauth.lerPedido(pedido || {});
		if (p.erro) return void res.status(422).json({ message: p.erro });
		if (p.recusa) return void res.json({ retorno: p.recusa });
		res.json({ retorno: oauth.retornar(p.retorno, codigo ? { code: String(codigo), state: p.estado } : { error: 'access_denied', state: p.estado }) });
	}));
	router.post('/mcp/central/situacao', rota(async (req, res) => {
		res.json({ endereco: enderecos.recurso(), falha: await situacao((req.body || {}).cnpj) });
	}));
}

module.exports = { MSG, destino, trocar, cancelar, repassar, montar };
