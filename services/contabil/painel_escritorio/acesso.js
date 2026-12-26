const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const loginXkey = require('../../geral/login_xkey');
const { normalizarCnpj } = require('../../geral/empresa_cnpj');

/*
 * Entrada no painel do escritório: o e-mail e a senha da conta Xkey, conferidos na Xkey, trocados por uma chave de 12 horas com
 * tipo próprio, que não serve em nenhuma outra rota. A lista de clientes devolvida pela Xkey fica na memória desta API; a senha
 * não fica. Se a API reiniciar, a chave deixa de valer (401 chave_invalida) e o SAX Web entra de novo.
 *
 * Cliente com servidor próprio (url_node): na entrada, esta API pede uma chave do painel à API dele, com remoto: true, como no
 * login. É a única hora em que a senha está disponível; se a API dele não respondeu, `refazer` avisa o SAX Web para entrar de novo.
 */

const TIPO = 'contador_painel';
const VALIDADE_S = 12 * 60 * 60;
const MAX_POR_USUARIO = 5;
const sessoes = new Map(); // sid -> sessão

function limpar() {
	const agora = Date.now();
	for (const [sid, s] of sessoes) if (s.expira < agora) sessoes.delete(sid);
}

/** Endereço da API de cada cliente com servidor próprio e a chave do painel nela: [{ api, empresas, chave, motivo }]. */
async function entrarNosServidores(itens, email, senha) {
	const { localizar } = require('../../geral/fila_xkey');
	const grupos = new Map();
	const semServidor = [];
	for (const item of itens) {
		const empresa = await localizar(item.cnpj).catch(() => null);
		if (!empresa || !empresa.urlApi) { semServidor.push(item); continue; }
		const api = loginXkey.baseApi(empresa.urlApi);
		if (!grupos.has(api)) grupos.set(api, { api, empresas: [], chave: null, motivo: null });
		grupos.get(api).empresas.push(item);
	}
	await Promise.all([...grupos.values()].map(async (g) => {
		try {
			const r = await loginXkey.postarXkey(`${g.api}contador_painel/entrar`, { email, senha, remoto: true, cnpjs: g.empresas.map((e) => e.cnpj) }, 10000);
			if (r.ok && r.json && typeof r.json.chave === 'string') g.chave = r.json.chave;
			else g.motivo = r.status === 429 || r.status >= 500 ? 'FORA' : 'ENTRAR';
		} catch (e) { g.motivo = 'FORA'; }
	}));
	return [...grupos.values(), ...(semServidor.length ? [{ api: null, empresas: semServidor, chave: null, motivo: 'FORA' }] : [])];
}

/** { email, senha } → { chave, validade, empresas }. Com remoto (chamada da API central), só os `cnpjs`, todos lidos aqui. */
async function entrar({ email, senha, remoto = false, cnpjs = null } = {}) {
	const { usuario, empresas } = await loginXkey.conferirXkey(email, senha);
	const so = remoto && Array.isArray(cnpjs) ? new Set(cnpjs.map(normalizarCnpj)) : null;
	const itens = so ? empresas.filter((e) => so.has(e.cnpj)) : empresas;
	const proprios = remoto ? [] : itens.filter((e) => e.servidor_proprio);
	limpar();
	const doUsuario = [...sessoes.values()].filter((s) => s.usuario.id === usuario.id && s.remoto === remoto);
	doUsuario.slice(0, Math.max(0, doUsuario.length - MAX_POR_USUARIO + 1)).forEach((s) => sessoes.delete(s.sid));
	const sid = crypto.randomBytes(18).toString('hex');
	const sessao = {
		sid, usuario: { id: usuario.id }, remoto, expira: Date.now() + VALIDADE_S * 1000,
		locais: itens.filter((e) => !proprios.includes(e)), proprios,
		// Em segundo plano: um servidor fora do ar não segura a entrada
		servidores: proprios.length ? entrarNosServidores(proprios, usuario.email, senha).catch(() => [{ api: null, empresas: proprios, chave: null, motivo: 'FORA' }]) : null,
		refazer: false, donos: new Map(), cache: new Map(), lendo: new Map(), fila: [], ativas: 0,
	};
	sessoes.set(sid, sessao);
	const chave = jwt.sign({ tipo: TIPO, sid }, process.env.SECRET, { expiresIn: VALIDADE_S });
	return { chave, validade: VALIDADE_S, empresas: itens.length, usuario: usuario.id };
}

/** Sessão da chave (header x-chave-painel), ou null se venceu, não é do painel ou a API reiniciou. */
function sessaoDa(chave) {
	if (!chave || typeof chave !== 'string') return null;
	try {
		const d = jwt.verify(chave, process.env.SECRET);
		const s = d && d.tipo === TIPO ? sessoes.get(d.sid) : null;
		return s && s.expira > Date.now() ? s : null;
	} catch (e) { return null; }
}

module.exports = { TIPO, VALIDADE_S, entrar, sessaoDa, _sessoes: sessoes };
