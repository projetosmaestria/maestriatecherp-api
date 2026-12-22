/*
 * API de créditos da CBS simulada (Plataforma da CBS, Receita Federal) para o demo e os testes: token, solicitação,
 * situação e download, com os mesmos campos e erros da documentação oficial.
 *
 *   node demo/receita_cbs_simulada.js [porta]          (padrão 3086; API demo com CBS_URL_API=http://127.0.0.1:3086)
 *
 * Credencial aceita: qualquer ClientId que comece com "demo" e ClientSecret "segredo-demo". O arquivo devolvido vem de
 * RECEITA_CBS_DADOS (JSON { "<raiz>": [apuracao...] } com os créditos, gravado por demo/dados/creditos_ibscbs.js, e
 * { "debitos": { "<raiz>": [apuracao...] } } com os débitos, gravado por demo/dados/debitos_cbs.js); sem ele, lista vazia.
 * A cota de 4 solicitações por dia é por API (créditos e débitos), como na Receita.
 */
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');

const LIMITE_DIA = 4;

function criar({ dados = null, segundos = 5, limite = LIMITE_DIA } = {}) {
	const tiquetes = new Map();
	const usos = new Map();
	const lerDados = () => (typeof dados === 'function' ? dados() : dados) || {};
	const servidor = http.createServer((req, res) => {
		const partes = [];
		req.on('data', (p) => partes.push(p));
		req.on('end', () => {
			const responder = (status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corpo)); };
			const url = new URL(req.url, 'http://127.0.0.1');
			const corpo = Buffer.concat(partes).toString('utf8');
			if (url.pathname === '/token') {
				const [id, segredo] = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString('utf8').split(':');
				if (!/grant_type=client_credentials/.test(corpo) || !/^demo/.test(id || '') || segredo !== 'segredo-demo') return responder(401, { error: 'invalid_client' });
				return responder(200, { access_token: 'token-demo', token_type: 'Bearer', expires_in: 3600 });
			}
			const arquivo = url.pathname.match(/^\/arquivo\/([^/]+)$/);
			if (arquivo) {
				const t = tiquetes.get(arquivo[1]);
				if (!t || url.searchParams.get('assinatura') !== t.assinatura || req.headers.authorization) return responder(403, {});
				const dados = lerDados();
				const lista = t.api === 'debitos' ? (dados.debitos || {})[t.base] : (dados.creditos || dados)[t.base];
				return responder(200, { tiqueteSolicitacao: arquivo[1], ni: t.base, niConsumidor: `${t.base}000191`, geradoEm: new Date().toISOString(), apuracao: lista || [] });
			}
			const m = url.pathname.match(/^\/(?:prr-)?apuracao-cbs\/v2\/(creditos|debitos|situacao|download)\/([^/]+)$/);
			if (!m) return responder(404, { codigoErro: 'NAO_ENCONTRADO', mensagemErro: 'recurso inexistente' });
			if (req.headers.authorization !== 'Bearer token-demo') return responder(401, { codigoErro: 'NAO_AUTORIZADO', mensagemErro: 'token inválido' });
			if ((m[1] === 'creditos' || m[1] === 'debitos') && req.method === 'POST') {
				const dia = `${m[1]}|${m[2]}|${new Date().toDateString()}`;
				if ((usos.get(dia) || 0) >= limite) return responder(429, { codigoErro: 'LIMITE', mensagemErro: 'Too many requests' });
				if (!/^\d{8}$/.test(m[2])) return responder(400, { codigoErro: 'REQUISICAO_INVALIDA', mensagemErro: 'NI inválido' });
				usos.set(dia, (usos.get(dia) || 0) + 1);
				const tiquete = `${crypto.randomUUID()}.${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
				tiquetes.set(tiquete, { api: m[1], base: m[2], pronto: Date.now() + segundos * 1000, assinatura: crypto.randomBytes(8).toString('hex') });
				return responder(201, { tiqueteSolicitacao: tiquete, tEASegundos: segundos || -1 });
			}
			const t = tiquetes.get(decodeURIComponent(m[2]));
			if (!t) return responder(404, { situacao: m[1] === 'situacao' ? 'ERRO' : undefined, codigoErro: 'ARQUIVO_INDISPONIVEL', mensagemErro: 'solicitação inexistente' });
			const pronto = Date.now() >= t.pronto;
			if (m[1] === 'situacao') return responder(200, { situacao: pronto ? 'CONCLUIDA' : 'EM_PROCESSAMENTO' });
			if (!pronto) return responder(404, { codigoErro: 'ARQUIVO_INDISPONIVEL', mensagemErro: 'Arquivo de retorno indisponível' });
			return responder(200, { urlAssinada: `http://127.0.0.1:${servidor.address().port}/arquivo/${decodeURIComponent(m[2])}?assinatura=${t.assinatura}`, urlAssinadaExpiraEm: new Date(Date.now() + 3600000).toISOString() });
		});
	});
	return servidor;
}

module.exports = { criar };

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3086;
	const arquivo = process.env.RECEITA_CBS_DADOS;
	criar({ dados: () => (arquivo && fs.existsSync(arquivo) ? JSON.parse(fs.readFileSync(arquivo, 'utf8')) : {}) }).listen(porta, '127.0.0.1', () => console.log(`Receita (CBS) simulada em http://127.0.0.1:${porta}`));
}
