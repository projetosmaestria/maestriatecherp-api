const crypto = require('crypto');

/*
 * Agenda > Google Agenda: configuração da aplicação da Xkey no Google Cloud, criptografia dos acessos de cada
 * colaborador (agenda_google_conta) e o "state" assinado do OAuth.
 *
 * Tudo vem do .env da instalação, lido a cada uso. Sem as variáveis a conexão fica indisponível (503 com o aviso) e o
 * resto da agenda funciona normalmente.
 *
 *   GOOGLE_AGENDA_CLIENT_ID       ID do cliente OAuth (projeto da Xkey no Google Cloud, tipo "Aplicativo da Web")
 *   GOOGLE_AGENDA_CLIENT_SECRET   chave secreta do cliente (nunca vai para log nem resposta)
 *   GOOGLE_AGENDA_REDIRECT_URI    URL de retorno desta API, idêntica à cadastrada no cliente OAuth
 *                                 (ex.: https://api.cliente.com.br/google_agenda/retorno; local: http://localhost:3010/google_agenda/retorno)
 *   GOOGLE_AGENDA_CHAVE           chave AES-256 (32 bytes em base64 ou 64 caracteres hexadecimais) dos acessos gravados
 *                                 no banco e da assinatura do state; fora do banco e do código
 *   GOOGLE_AGENDA_CHAVE_ANTERIOR  (opcional) chave anterior, só para ler o que foi gravado antes de uma troca
 *   GOOGLE_AGENDA_AGENDADO=S      liga a sincronização a cada 5 minutos (cron.js)
 *   GOOGLE_AGENDA_AUTH_URL, GOOGLE_AGENDA_TOKEN_URL, GOOGLE_AGENDA_REVOKE_URL, GOOGLE_AGENDA_API_URL
 *                                 (opcionais) endereços do Google; o ambiente demo aponta para o simulador
 *
 * Formato gravado: v1.<id da chave>.<iv>.<tag>.<dados> (AES-256-GCM, base64url; o contexto entra como AAD, então um
 * valor copiado para outra conta não abre). State: <dados base64url>.<HMAC-SHA256>, válido por 15 minutos; o PKCE
 * (S256) é derivado do próprio state, então só quem emitiu consegue trocar o código pelo acesso.
 */

const ALGORITMO = 'aes-256-gcm';
const VERSAO = 'v1';
const VALIDADE_STATE_S = 15 * 60;
const ESCOPOS = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events'];

class ErroGoogle extends Error {
	constructor(mensagem, { status = 400, reconectar = false, codigo = '' } = {}) {
		super(mensagem);
		this.status = status;
		this.reconectar = reconectar;
		this.codigo = codigo;
	}
}

const texto = (v) => String(v ?? '').trim();
const semBarra = (v) => texto(v).replace(/\/+$/, '');

function config(env = process.env) {
	return {
		clientId: texto(env.GOOGLE_AGENDA_CLIENT_ID),
		clientSecret: texto(env.GOOGLE_AGENDA_CLIENT_SECRET),
		redirectUri: texto(env.GOOGLE_AGENDA_REDIRECT_URI),
		authUrl: semBarra(env.GOOGLE_AGENDA_AUTH_URL) || 'https://accounts.google.com/o/oauth2/v2/auth',
		tokenUrl: semBarra(env.GOOGLE_AGENDA_TOKEN_URL) || 'https://oauth2.googleapis.com/token',
		revokeUrl: semBarra(env.GOOGLE_AGENDA_REVOKE_URL) || 'https://oauth2.googleapis.com/revoke',
		apiUrl: semBarra(env.GOOGLE_AGENDA_API_URL) || 'https://www.googleapis.com/calendar/v3',
		agendado: texto(env.GOOGLE_AGENDA_AGENDADO).toUpperCase() === 'S',
	};
}

/** Variáveis que faltam para a conexão funcionar (vazio = configurada). */
function pendencias(env = process.env) {
	const c = config(env);
	const faltam = [];
	if (!c.clientId) faltam.push('GOOGLE_AGENDA_CLIENT_ID');
	if (!c.clientSecret) faltam.push('GOOGLE_AGENDA_CLIENT_SECRET');
	if (!c.redirectUri) faltam.push('GOOGLE_AGENDA_REDIRECT_URI');
	try { if (!interpretarChave(env.GOOGLE_AGENDA_CHAVE)) faltam.push('GOOGLE_AGENDA_CHAVE'); } catch (e) { faltam.push('GOOGLE_AGENDA_CHAVE (inválida)'); }
	return faltam;
}

function exigirConfiguracao(env = process.env) {
	const faltam = pendencias(env);
	if (faltam.length) {
		throw new ErroGoogle(`A ligação com o Google Agenda ainda não está configurada no servidor da API (falta: ${faltam.join(', ')}). Avise o suporte da MaestriaTech.`, { status: 503 });
	}
	return config(env);
}

/* ---------- Criptografia ---------- */

function interpretarChave(valor) {
	const t = texto(valor);
	if (!t) return null;
	let buf = null;
	if (/^[0-9a-f]{64}$/i.test(t)) buf = Buffer.from(t, 'hex');
	else buf = Buffer.from(t.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
	if (!buf || buf.length !== 32) throw new ErroGoogle('GOOGLE_AGENDA_CHAVE inválida: use 32 bytes em base64 ou 64 caracteres hexadecimais.', { status: 503 });
	return buf;
}

const idDaChave = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);

function chaves(env = process.env) {
	const atual = interpretarChave(env.GOOGLE_AGENDA_CHAVE);
	if (!atual) throw new ErroGoogle('A chave de criptografia do Google Agenda (GOOGLE_AGENDA_CHAVE) não está configurada no servidor da API.', { status: 503 });
	const todas = new Map([[idDaChave(atual), atual]]);
	const anterior = interpretarChave(env.GOOGLE_AGENDA_CHAVE_ANTERIOR);
	if (anterior) todas.set(idDaChave(anterior), anterior);
	return { atual: { id: idDaChave(atual), chave: atual }, todas };
}

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64u = (t) => Buffer.from(String(t).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function cifrar(valor, contexto, env = process.env) {
	if (valor === null || valor === undefined || valor === '') return null;
	const { atual } = chaves(env);
	const iv = crypto.randomBytes(12);
	const c = crypto.createCipheriv(ALGORITMO, atual.chave, iv);
	c.setAAD(Buffer.from(String(contexto), 'utf8'));
	const dados = Buffer.concat([c.update(String(valor), 'utf8'), c.final()]);
	return [VERSAO, atual.id, b64u(iv), b64u(c.getAuthTag()), b64u(dados)].join('.');
}

function decifrar(valor, contexto, env = process.env) {
	if (valor === null || valor === undefined || valor === '') return null;
	const partes = String(valor).split('.');
	const reconectar = { status: 409, reconectar: true };
	if (partes.length !== 5 || partes[0] !== VERSAO) throw new ErroGoogle('Acesso ao Google gravado em formato desconhecido: conecte de novo.', reconectar);
	const chave = chaves(env).todas.get(partes[1]);
	if (!chave) throw new ErroGoogle('O acesso ao Google foi gravado com outra chave de criptografia: conecte de novo.', reconectar);
	try {
		const d = crypto.createDecipheriv(ALGORITMO, chave, deB64u(partes[2]));
		d.setAAD(Buffer.from(String(contexto), 'utf8'));
		d.setAuthTag(deB64u(partes[3]));
		return Buffer.concat([d.update(deB64u(partes[4])), d.final()]).toString('utf8');
	} catch (e) {
		throw new ErroGoogle('Não foi possível ler o acesso ao Google gravado: conecte de novo.', reconectar);
	}
}

/* ---------- State do OAuth ---------- */

function chaveDerivada(finalidade, env) {
	return crypto.createHmac('sha256', chaves(env).atual.chave).update(`saxweb-google-agenda:${finalidade}`).digest();
}
const assinatura = (dados, env) => b64u(crypto.createHmac('sha256', chaveDerivada('state', env)).update(dados).digest());

/** state com { cnpj, usuario, retorno }. */
function criarState({ cnpj, usuario, retorno = '' }, { agora = Date.now(), env = process.env } = {}) {
	if (!usuario) throw new ErroGoogle('Dados incompletos para iniciar a conexão.');
	const p = { v: 1, c: String(cnpj || '-'), u: Number(usuario), r: String(retorno || '').slice(0, 300), n: b64u(crypto.randomBytes(16)), t: Math.floor(agora / 1000) };
	const dados = b64u(Buffer.from(JSON.stringify(p), 'utf8'));
	return `${dados}.${assinatura(dados, env)}`;
}

function conferirState(state, { agora = Date.now(), env = process.env } = {}) {
	const partes = String(state || '').split('.');
	if (partes.length !== 2 || !partes[0] || !partes[1]) throw new ErroGoogle('Retorno da autorização inválido.');
	const esperada = Buffer.from(assinatura(partes[0], env));
	const recebida = Buffer.from(partes[1]);
	if (esperada.length !== recebida.length || !crypto.timingSafeEqual(esperada, recebida)) throw new ErroGoogle('Retorno da autorização não foi emitido por esta instalação.');
	let p = null;
	try { p = JSON.parse(deB64u(partes[0]).toString('utf8')); } catch (e) { p = null; }
	if (!p || p.v !== 1) throw new ErroGoogle('Retorno da autorização em formato desconhecido.');
	const idade = Math.floor(agora / 1000) - Number(p.t);
	if (!(idade >= -60 && idade <= VALIDADE_STATE_S)) throw new ErroGoogle('A autorização demorou demais: comece a conexão de novo.');
	return { cnpj: p.c, usuario: Number(p.u), retorno: p.r || '', nonce: p.n };
}

const verificadorPkce = (nonce, env = process.env) => b64u(crypto.createHmac('sha256', chaveDerivada('pkce', env)).update(String(nonce)).digest());
const desafioPkce = (verificador) => b64u(crypto.createHash('sha256').update(verificador).digest());

/** Endereço de volta à tela: https, ou http só em localhost (desenvolvimento). */
function urlSegura(url) {
	try {
		const u = new URL(url);
		if (u.protocol === 'https:') return true;
		return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
	} catch (e) {
		return false;
	}
}

module.exports = {
	ESCOPOS, ErroGoogle, config, pendencias, exigirConfiguracao, cifrar, decifrar, criarState, conferirState, verificadorPkce, desafioPkce, urlSegura,
};
