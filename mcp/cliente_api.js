const http = require('http');
const https = require('https');
const acesso = require('./acesso');
const bancoEmpresa = require('../utils/banco_empresa');

/*
 * Chama a própria API (endereço local, mesma porta) como o usuário da conexão. Assim a consulta do assistente passa pelo
 * caminho de sempre: empresa, usuário ativo, permissões, liberação de filial e regras de cada tela.
 */
const PRAZO_MS = 60000;
const TAMANHO_MAXIMO = 20 * 1024 * 1024;

class ErroApi extends Error {
	constructor(status, mensagem) {
		super(mensagem);
		this.status = status;
	}
}

/** Mensagem da API sem o HTML dos avisos da tela. */
const semHtml = (t) => String(t || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')
	.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

function mensagemDoErro(status, corpo) {
	if (status === 401) return 'O acesso ao MaestriaTech não vale mais. Conecte o assistente de novo.';
	if (status === 404) return 'Registro não encontrado, ou de uma empresa que não está liberada para o usuário.';
	if (status >= 500) return 'O MaestriaTech não conseguiu responder agora. Tente de novo em instantes.';
	return semHtml(corpo && (corpo.message || corpo.mensagem)) || 'O MaestriaTech recusou a consulta.';
}

function consultar(usuario, caminho, parametros = {}) {
	const busca = new URLSearchParams();
	for (const [k, v] of Object.entries(parametros)) {
		if (v !== undefined && v !== null && v !== '') busca.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
	}
	const seguro = process.env.MODE === 'HTTPS';
	const headers = { 'x-access-token': acesso.emitirInterno(usuario), accept: 'application/json' };
	// Banco único: a API exige o token de aplicação junto com o do usuário (o do .env no demo; o da central no cliente)
	const tokenApi = bancoEmpresa.multiEmpresa() ? process.env.MCP_TOKEN_API : usuario.tokenApi || process.env.MCP_TOKEN_API;
	if (tokenApi) headers['token-api-sax'] = tokenApi;

	return new Promise((resolve, reject) => {
		const falha = () => reject(new ErroApi(503, mensagemDoErro(503)));
		const req = (seguro ? https : http).request({
			host: '127.0.0.1', port: process.env.PORT, method: 'GET', headers,
			path: `${caminho}${busca.size ? `?${busca}` : ''}`,
			// O certificado é do domínio público e a chamada é para esta mesma máquina
			...(seguro ? { rejectUnauthorized: false } : {}),
		}, (res) => {
			const partes = [];
			let tamanho = 0;
			res.on('data', (p) => {
				tamanho += p.length;
				if (tamanho > TAMANHO_MAXIMO) return req.destroy(new Error('resposta grande demais'));
				partes.push(p);
			});
			res.on('error', falha);
			res.on('end', () => {
				let corpo = null;
				try { corpo = JSON.parse(Buffer.concat(partes).toString('utf8')); } catch (e) { /* resposta sem JSON */ }
				if (res.statusCode >= 400 || !corpo) return reject(new ErroApi(res.statusCode, mensagemDoErro(corpo ? res.statusCode : 502, corpo)));
				resolve(corpo);
			});
		});
		req.setTimeout(PRAZO_MS, () => req.destroy(new Error('tempo esgotado')));
		req.on('error', (e) => { console.error('[MCP] Falha ao chamar a API:', caminho, e.message); falha(); });
		req.end();
	});
}

module.exports = { consultar, ErroApi, semHtml };
