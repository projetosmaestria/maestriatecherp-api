// Simulador do Google (OAuth e Calendar API v3) para o ambiente demo e os testes do Google Agenda da agenda (dados
// fictícios; nada sai da máquina). Nenhum teste do SAX Web chama o Google de verdade. A API demo usa
// GOOGLE_AGENDA_AUTH_URL / TOKEN_URL / REVOKE_URL / API_URL apontando para cá (subir.sh).
// Sozinho: node demo/google_agenda_simulado.js [porta]   (padrão 3087)
// Nos testes: const sim = require('./demo/google_agenda_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas:
//   GET    /o/oauth2/v2/auth             a "tela de consentimento": volta na hora ao redirect_uri com code e state
//                                        (?negar=1 simula a recusa: error=access_denied)
//   POST   /token                        authorization_code (confere o PKCE S256) e refresh_token; devolve id_token com o e-mail
//   POST   /revoke
//   GET    /calendar/v3/calendars/primary/events          lista do período (timeMin/timeMax), com 3 eventos fictícios do usuário
//   POST   /calendar/v3/calendars/primary/events          inclui (conferenceDataVersion=1 + createRequest → hangoutLink)
//   PATCH  /calendar/v3/calendars/primary/events/:id
//   DELETE /calendar/v3/calendars/primary/events/:id
// Controle dos testes: GET /_simular/estado, POST /_simular/limpar, POST /_simular/revogar (próximo uso do acesso → 401)
const http = require('http');
const crypto = require('crypto');

const EMAIL = 'agenda.demonstracao@exemplo.com.br';
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const p2 = (n) => String(n).padStart(2, '0');

function diaMais(dias) {
	const d = new Date(Date.now() - 3 * 3600000 + dias * 86400000);
	return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
}

/** Eventos do próprio usuário no Google (fictícios), relativos a hoje. */
function eventosIniciais() {
	return [
		{ id: 'g0demo1', summary: 'Dentista', start: { dateTime: `${diaMais(1)}T10:00:00-03:00` }, end: { dateTime: `${diaMais(1)}T11:00:00-03:00` }, status: 'confirmed' },
		{ id: 'g0demo2', summary: 'Almoço com fornecedor', start: { dateTime: `${diaMais(2)}T12:00:00-03:00` }, end: { dateTime: `${diaMais(2)}T13:30:00-03:00` }, status: 'confirmed' },
		{ id: 'g0demo3', summary: 'Lembrete (disponível)', transparency: 'transparent', start: { dateTime: `${diaMais(1)}T15:00:00-03:00` }, end: { dateTime: `${diaMais(1)}T15:30:00-03:00` }, status: 'confirmed' },
	];
}

function criar() {
	let eventos = eventosIniciais();
	const codigos = new Map(); // code → { desafio, redirect }
	const acessos = new Set();
	const renovacoes = new Set();
	let seq = 1;
	let revogado = false;
	const chamadas = [];

	const responder = (res, status, corpo) => {
		res.writeHead(status, { 'Content-Type': 'application/json' });
		res.end(corpo === undefined ? '' : JSON.stringify(corpo));
	};
	const lerCorpo = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => ok(d)); });
	const autorizado = (req) => {
		const t = String(req.headers.authorization || '').replace(/^Bearer /, '');
		return !revogado && acessos.has(t);
	};
	const novoAcesso = () => { const t = `ya29.demo-${crypto.randomBytes(8).toString('hex')}`; acessos.add(t); return t; };
	const idToken = () => `${b64u(JSON.stringify({ alg: 'none' }))}.${b64u(JSON.stringify({ email: EMAIL, sub: '1000' }))}.`;

	const servidor = http.createServer(async (req, res) => {
		const u = new URL(req.url, 'http://127.0.0.1');
		const corpoTexto = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await lerCorpo(req) : '';
		chamadas.push(`${req.method} ${u.pathname}`);
		try {
			if (req.method === 'GET' && u.pathname === '/o/oauth2/v2/auth') {
				const volta = new URL(u.searchParams.get('redirect_uri'));
				volta.searchParams.set('state', u.searchParams.get('state') || '');
				if (u.searchParams.get('negar')) volta.searchParams.set('error', 'access_denied');
				else {
					const code = `4/demo-${crypto.randomBytes(6).toString('hex')}`;
					codigos.set(code, { desafio: u.searchParams.get('code_challenge'), redirect: u.searchParams.get('redirect_uri') });
					volta.searchParams.set('code', code);
					volta.searchParams.set('scope', u.searchParams.get('scope') || '');
				}
				res.writeHead(302, { Location: volta.toString() });
				return res.end();
			}
			if (req.method === 'POST' && u.pathname === '/token') {
				const f = new URLSearchParams(corpoTexto);
				if (f.get('grant_type') === 'authorization_code') {
					const c = codigos.get(f.get('code'));
					codigos.delete(f.get('code'));
					const desafio = b64u(crypto.createHash('sha256').update(String(f.get('code_verifier') || '')).digest());
					if (!c || c.desafio !== desafio || c.redirect !== f.get('redirect_uri')) return responder(res, 400, { error: 'invalid_grant' });
					const renovacao = `1//demo-${crypto.randomBytes(8).toString('hex')}`;
					renovacoes.add(renovacao);
					revogado = false;
					return responder(res, 200, {
						access_token: novoAcesso(), expires_in: 3599, refresh_token: renovacao, id_token: idToken(), token_type: 'Bearer',
						scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.events',
					});
				}
				if (f.get('grant_type') === 'refresh_token') {
					if (revogado || !renovacoes.has(f.get('refresh_token'))) return responder(res, 400, { error: 'invalid_grant' });
					return responder(res, 200, { access_token: novoAcesso(), expires_in: 3599, token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/calendar.events' });
				}
				return responder(res, 400, { error: 'unsupported_grant_type' });
			}
			if (req.method === 'POST' && u.pathname === '/revoke') {
				renovacoes.delete(new URLSearchParams(corpoTexto).get('token'));
				return responder(res, 200, {});
			}
			const m = u.pathname.match(/^\/calendar\/v3\/calendars\/primary\/events(?:\/([^/]+))?$/);
			if (m) {
				if (!autorizado(req)) return responder(res, 401, { error: { code: 401, status: 'UNAUTHENTICATED' } });
				const id = m[1] ? decodeURIComponent(m[1]) : '';
				if (req.method === 'GET' && !id) {
					const ini = Date.parse(u.searchParams.get('timeMin'));
					const fim = Date.parse(u.searchParams.get('timeMax'));
					const items = eventos.filter((e) => e.status !== 'cancelled' && Date.parse(e.start.dateTime || e.start.date) < fim && Date.parse(e.end.dateTime || e.end.date) > ini);
					return responder(res, 200, { items });
				}
				if (req.method === 'POST' && !id) {
					const e = JSON.parse(corpoTexto || '{}');
					const novo = { ...e, id: `sax${seq++}demo`, status: 'confirmed' };
					delete novo.conferenceData;
					if (u.searchParams.get('conferenceDataVersion') === '1' && e.conferenceData && e.conferenceData.createRequest) {
						novo.hangoutLink = `https://meet.google.com/demo-${crypto.randomBytes(2).toString('hex')}-sax`;
					}
					eventos.push(novo);
					return responder(res, 200, novo);
				}
				const i = eventos.findIndex((e) => e.id === id && e.status !== 'cancelled');
				if (i < 0) return responder(res, 404, { error: { code: 404, status: 'NOT_FOUND' } });
				if (req.method === 'PATCH') {
					const e = JSON.parse(corpoTexto || '{}');
					const alterado = { ...eventos[i], ...e };
					delete alterado.conferenceData;
					if (e.conferenceData && !alterado.hangoutLink) alterado.hangoutLink = `https://meet.google.com/demo-${crypto.randomBytes(2).toString('hex')}-sax`;
					eventos[i] = alterado;
					return responder(res, 200, alterado);
				}
				if (req.method === 'DELETE') {
					eventos[i] = { ...eventos[i], status: 'cancelled' };
					res.writeHead(204);
					return res.end();
				}
			}
			if (u.pathname === '/_simular/estado') return responder(res, 200, { eventos, chamadas: chamadas.slice(-50), revogado });
			if (u.pathname === '/_simular/limpar') { eventos = eventosIniciais(); chamadas.length = 0; revogado = false; return responder(res, 200, {}); }
			if (u.pathname === '/_simular/revogar') { revogado = true; return responder(res, 200, {}); }
			return responder(res, 404, { error: { code: 404, status: 'NOT_FOUND' } });
		} catch (erro) {
			return responder(res, 500, { error: { code: 500, message: erro.message } });
		}
	});

	return {
		ouvir: (porta = 3087) => new Promise((ok) => servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port))),
		fechar: () => new Promise((ok) => servidor.close(() => ok())),
		estado: () => ({ eventos, chamadas }),
	};
}

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3087;
	criar().ouvir(porta).then((p) => console.log(`Google simulado (OAuth e Calendar) em http://127.0.0.1:${p}`));
}

module.exports = { criar, EMAIL };
