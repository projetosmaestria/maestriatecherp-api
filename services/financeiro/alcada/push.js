const crypto = require('crypto');
const fs = require('fs');
const b = require('../baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Notificação push do aplicativo pelo Firebase Cloud Messaging (API HTTP v1), sem dependência nova:
 * - credencial: arquivo JSON da conta de serviço do projeto Firebase, no caminho de FCM_CREDENCIAIS
 *   (bancoEmpresa.config: EMPRESA_<PREFIXO>_FCM_CREDENCIAIS no .env, senão FCM_CREDENCIAIS). Sem a variável, não envia
 *   nada (o aviso continua no sino) — é o caso enquanto o projeto Firebase e a conta Apple do cliente não existirem;
 * - o token de acesso OAuth (JWT RS256 assinado com a chave da conta de serviço) fica em cache por credencial;
 * - tokens de aparelho recusados pelo FCM (UNREGISTERED / 404) são apagados de app_dispositivo.
 */

const ESCOPO = 'https://www.googleapis.com/auth/firebase.messaging';
const cacheToken = new Map();
const cacheCredencial = new Map();

function credencial() {
	const caminho = bancoEmpresa.config('FCM_CREDENCIAIS');
	if (!caminho) return null;
	if (!cacheCredencial.has(caminho)) {
		try {
			const c = JSON.parse(fs.readFileSync(caminho, 'utf8'));
			cacheCredencial.set(caminho, c.client_email && c.private_key && c.project_id ? c : null);
		} catch (e) {
			console.error('[Push] Credencial do Firebase ilegível:', e.message);
			cacheCredencial.set(caminho, null);
		}
	}
	return cacheCredencial.get(caminho);
}

/** JWT da conta de serviço para trocar por um token de acesso (RFC 7523). */
function jwtDaConta(c, agora = Math.floor(Date.now() / 1000)) {
	const parte = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
	const cabecalho = parte({ alg: 'RS256', typ: 'JWT' });
	const corpo = parte({ iss: c.client_email, scope: ESCOPO, aud: c.token_uri || 'https://oauth2.googleapis.com/token', iat: agora, exp: agora + 3600 });
	const assinatura = crypto.createSign('RSA-SHA256').update(`${cabecalho}.${corpo}`).sign(c.private_key).toString('base64url');
	return `${cabecalho}.${corpo}.${assinatura}`;
}

async function tokenDeAcesso(c) {
	const guardado = cacheToken.get(c.client_email);
	if (guardado && guardado.ate > Date.now() + 60000) return guardado.token;
	const r = await fetch(c.token_uri || 'https://oauth2.googleapis.com/token', {
		method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwtDaConta(c) }),
	});
	const j = await r.json().catch(() => ({}));
	if (!r.ok || !j.access_token) throw new Error(`token OAuth recusado (${r.status}): ${JSON.stringify(j).slice(0, 200)}`);
	cacheToken.set(c.client_email, { token: j.access_token, ate: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
	return j.access_token;
}

/**
 * Envia a notificação a todos os aparelhos ativos do usuário: { titulo, mensagem, dados: { chave: texto } }.
 * Devolve quantos aparelhos receberam (0 sem credencial ou sem aparelho). Nunca lança erro.
 */
async function enviarUsuario(usuarioId, { titulo, mensagem, dados = {} }) {
	try {
		const c = credencial();
		if (!c) return 0;
		const aparelhos = await b.consultar(`SELECT ID AS id, PUSH_TOKEN AS token FROM ${b.PRI()}.app_dispositivo
			WHERE USUARIO_ID = :u AND ATIVO = 'S' AND PUSH_TOKEN <> ''`, { u: usuarioId }).catch(() => []);
		if (!aparelhos.length) return 0;
		const acesso = await tokenDeAcesso(c);
		const data = Object.fromEntries(Object.entries(dados).map(([k, v]) => [k, String(v ?? '')]));
		let enviados = 0;
		for (const a of aparelhos) {
			const r = await fetch(`https://fcm.googleapis.com/v1/projects/${c.project_id}/messages:send`, {
				method: 'POST', headers: { Authorization: `Bearer ${acesso}`, 'Content-Type': 'application/json' },
				body: JSON.stringify({ message: {
					token: a.token, notification: { title: String(titulo).slice(0, 120), body: String(mensagem).slice(0, 500) }, data,
					android: { priority: 'high' }, apns: { payload: { aps: { sound: 'default' } } },
				} }),
			});
			if (r.ok) { enviados += 1; continue; }
			const j = await r.json().catch(() => ({}));
			const status = j && j.error && (j.error.status || '');
			if (r.status === 404 || status === 'NOT_FOUND' || JSON.stringify(j).includes('UNREGISTERED')) {
				await b.executar(`UPDATE ${b.PRI()}.app_dispositivo SET PUSH_TOKEN = '' WHERE ID = :id`, { id: a.id }).catch(() => {});
			} else {
				console.error(`[Push] FCM recusou (${r.status}):`, JSON.stringify(j).slice(0, 200));
			}
		}
		return enviados;
	} catch (erro) {
		console.error('[Push] Erro ao enviar:', erro.message || erro);
		return 0;
	}
}

module.exports = { enviarUsuario, _internos: { jwtDaConta } };
