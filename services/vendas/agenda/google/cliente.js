const S = require('./seguranca');
const { ErroGoogle } = S;

/*
 * Agenda > Google Agenda: chamadas ao Google (OAuth e Calendar API v3), sem banco.
 *
 *   urlAutorizacao({ cnpj, usuario, retorno })   → endereço para o colaborador autorizar
 *   trocarCodigo(code, dadosState)               → { acesso, renovacao, expiraEm, escopos, email }
 *   renovar(renovacao)                           → { acesso, expiraEm, ... } (o Google mantém a mesma renovação)
 *   revogar(token)                                tira a autorização no Google (não falha a desconexão)
 *   listarEventos(acesso, { inicio, fim })       eventos do calendário principal no período (ISO com fuso)
 *   incluirEvento / alterarEvento / excluirEvento
 *
 * Erros viram ErroGoogle: 401/invalid_grant = reconectar (a autorização expirou ou foi revogada).
 */

const TEMPO_LIMITE_MS = 15000;

async function requisitar({ metodo = 'GET', url, token = '', json = null, form = null }) {
	const headers = { Accept: 'application/json' };
	let body;
	if (token) headers.Authorization = `Bearer ${token}`;
	if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
	if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
	let resposta;
	try {
		resposta = await fetch(url, { method: metodo, headers, body, signal: AbortSignal.timeout(TEMPO_LIMITE_MS) });
	} catch (erro) {
		throw new ErroGoogle(`O Google não respondeu (${erro.name === 'TimeoutError' ? 'tempo esgotado' : erro.message}). Tente de novo em alguns minutos.`, { status: 502 });
	}
	const textoResposta = await resposta.text();
	let dados = null;
	try { dados = textoResposta ? JSON.parse(textoResposta) : null; } catch (e) { dados = null; }
	if (!resposta.ok) {
		const codigo = (dados && (typeof dados.error === 'string' ? dados.error : dados.error && (dados.error.status || dados.error.code))) || '';
		const erro = new ErroGoogle(`O Google recusou a operação (${resposta.status}${codigo ? ` ${codigo}` : ''}).`, { status: 502, codigo: String(codigo) });
		erro.http = resposta.status;
		if (resposta.status === 401 || codigo === 'invalid_grant') {
			erro.status = 409;
			erro.reconectar = true;
			erro.message = 'A autorização do Google Agenda expirou ou foi revogada. Conecte de novo.';
		}
		throw erro;
	}
	return dados;
}

/** Dados do id_token (JWT) que vieram direto do Google pelo canal TLS do /token: só o e-mail é usado. */
function emailDoIdToken(idToken) {
	try {
		const payload = JSON.parse(Buffer.from(String(idToken).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
		return String(payload.email || '').slice(0, 150);
	} catch (e) {
		return '';
	}
}

function urlAutorizacao({ cnpj, usuario, retorno = '' }, { agora = Date.now(), env = process.env } = {}) {
	const c = S.exigirConfiguracao(env);
	const state = S.criarState({ cnpj, usuario, retorno }, { agora, env });
	const { nonce } = S.conferirState(state, { agora, env });
	const p = new URLSearchParams({
		client_id: c.clientId, redirect_uri: c.redirectUri, response_type: 'code', scope: S.ESCOPOS.join(' '),
		access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
		code_challenge: S.desafioPkce(S.verificadorPkce(nonce, env)), code_challenge_method: 'S256',
	});
	return `${c.authUrl}?${p.toString()}`;
}

function normalizarToken(r, agora = Date.now()) {
	if (!r || !r.access_token) throw new ErroGoogle('O Google não devolveu o acesso.', { status: 502 });
	const segundos = Number(r.expires_in) > 0 ? Number(r.expires_in) : 3600;
	return {
		acesso: String(r.access_token), renovacao: r.refresh_token ? String(r.refresh_token) : '', expiraEm: new Date(agora + segundos * 1000),
		escopos: String(r.scope || '').slice(0, 500), email: r.id_token ? emailDoIdToken(r.id_token) : '',
	};
}

async function trocarCodigo(code, dadosState, { agora = Date.now(), env = process.env } = {}) {
	if (!code) throw new ErroGoogle('O retorno da autorização veio sem o código.');
	const c = S.exigirConfiguracao(env);
	const t = normalizarToken(await requisitar({
		metodo: 'POST', url: c.tokenUrl,
		form: {
			grant_type: 'authorization_code', code: String(code), client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: c.redirectUri,
			code_verifier: S.verificadorPkce(dadosState.nonce, env),
		},
	}), agora);
	if (!t.renovacao) throw new ErroGoogle('O Google não devolveu a renovação do acesso. Remova o MaestriaTech em myaccount.google.com > Segurança > Apps de terceiros e conecte de novo.', { status: 502 });
	if (!t.escopos.includes('calendar.events')) throw new ErroGoogle('A permissão para ver e editar os eventos da agenda não foi marcada na tela do Google. Conecte de novo e marque essa opção.', { status: 422 });
	return t;
}

async function renovar(renovacao, { agora = Date.now(), env = process.env } = {}) {
	if (!renovacao) throw new ErroGoogle('A conta não tem a renovação do acesso gravada. Conecte de novo.', { status: 409, reconectar: true });
	const c = S.exigirConfiguracao(env);
	const t = normalizarToken(await requisitar({
		metodo: 'POST', url: c.tokenUrl, form: { grant_type: 'refresh_token', refresh_token: String(renovacao), client_id: c.clientId, client_secret: c.clientSecret },
	}), agora);
	if (!t.renovacao) t.renovacao = String(renovacao);
	return t;
}

async function revogar(token, { env = process.env } = {}) {
	if (!token) return;
	try {
		await requisitar({ metodo: 'POST', url: S.config(env).revokeUrl, form: { token } });
	} catch (e) { /* já revogado ou o Google fora do ar: a desconexão continua */ }
}

const eventos = (env) => `${S.config(env).apiUrl}/calendars/primary/events`;

/** Eventos do período (inicio/fim ISO 8601 com fuso), já expandidos (recorrentes viram ocorrências). */
async function listarEventos(acesso, { inicio, fim }, { env = process.env } = {}) {
	const lista = [];
	let pagina = '';
	for (let i = 0; i < 5; i++) {
		const p = new URLSearchParams({ timeMin: inicio, timeMax: fim, singleEvents: 'true', orderBy: 'startTime', maxResults: '250', showDeleted: 'false' });
		if (pagina) p.set('pageToken', pagina);
		const r = await requisitar({ url: `${eventos(env)}?${p.toString()}`, token: acesso });
		lista.push(...((r && r.items) || []));
		pagina = r && r.nextPageToken;
		if (!pagina) break;
	}
	return lista;
}

async function incluirEvento(acesso, corpo, { meet = false, env = process.env } = {}) {
	return requisitar({ metodo: 'POST', url: `${eventos(env)}${meet ? '?conferenceDataVersion=1' : ''}`, token: acesso, json: corpo });
}

async function alterarEvento(acesso, id, corpo, { env = process.env } = {}) {
	return requisitar({ metodo: 'PATCH', url: `${eventos(env)}/${encodeURIComponent(id)}`, token: acesso, json: corpo });
}

/** Exclui; o evento que já não existe no Google (404/410) conta como excluído. */
async function excluirEvento(acesso, id, { env = process.env } = {}) {
	try {
		await requisitar({ metodo: 'DELETE', url: `${eventos(env)}/${encodeURIComponent(id)}?sendUpdates=none`, token: acesso });
	} catch (erro) {
		if (erro.http === 404 || erro.http === 410) return;
		throw erro;
	}
}

module.exports = { urlAutorizacao, trocarCodigo, renovar, revogar, listarEventos, incluirEvento, alterarEvento, excluirEvento, normalizarToken, emailDoIdToken };
