const jwt = require('jsonwebtoken');
const acessoRestrito = require('../../geral/acesso_restrito');

/*
 * Entrada no Monitor da CBS (decisões 2 e 13): o e-mail e a senha do Acesso restrito, conferidos na Xkey
 * (acesso_restrito.listarEmpresas: equipe da Xkey nos grupos liberados), trocados por uma chave assinada de 12 horas
 * com tipo próprio (monitor_cbs), no molde do Atualizar banco. A chave não serve nas rotas do Atualizar banco nem o
 * contrário.
 *
 * A lista de empresas devolvida pela Xkey fica guardada na memória desta API junto do e-mail, com a mesma validade da
 * chave: abrir e atualizar o monitor não pedem a senha de novo. Se a API reiniciar, a lista se perde e o monitor
 * responde 401 (chave_invalida) pedindo para entrar de novo (a chave sozinha não basta).
 *
 * Modo de demonstração (MONITOR_CBS_DEMO=S): para o ambiente demo, que não fala com a Xkey. Só vale com MULTI_EMPRESA=N,
 * DB_PREFIX começando com "demo", banco local (DB_HOST 127.0.0.1, localhost ou host.docker.internal) e a chamada vinda
 * de endereço local ou da rede interna (o front do demo roda num container). Aí a entrada confere o usuário e a senha
 * no cadastro de colaboradores do banco demo (supervisor, ex.: demo / Demo@2026) e a lista é a empresa do banco. Em
 * qualquer outra configuração a variável é ignorada e a conferência é na Xkey.
 */

const TIPO = 'monitor_cbs';
const VALIDADE_S = 12 * 60 * 60;
const sessoes = new Map(); // e-mail em minúsculas -> { empresas, expira }

const HOSTS_LOCAIS = ['127.0.0.1', 'localhost', '::1', 'host.docker.internal'];
const ipLocal = (ip) => {
	const v = String(ip || '').replace(/^::ffff:/, '');
	return v === '127.0.0.1' || v === '::1' || /^10\./.test(v) || /^192\.168\./.test(v) || /^172\.(1[6-9]|2\d|3[01])\./.test(v);
};

/** O modo de demonstração vale nesta API e para esta chamada? */
function modoDemo(ip, env = process.env) {
	return env.MONITOR_CBS_DEMO === 'S' && env.MULTI_EMPRESA === 'N' && /^demo/i.test(String(env.DB_PREFIX || ''))
		&& HOSTS_LOCAIS.includes(String(env.DB_HOST || '').trim().toLowerCase()) && ipLocal(ip);
}

class ErroAcesso extends Error {
	constructor(mensagem, status) { super(mensagem); this.status = status; }
}

/** Demonstração: confere o colaborador supervisor do banco demo. */
async function conferirDemo(usuario, senha) {
	const acesso = require('../../vendas/colaborador_acesso');
	const v = await acesso.verificarLogin(usuario, senha);
	if (!v.ok) throw new ErroAcesso(v.mensagem || acessoRestrito.MSG_SEM_ACESSO, 401);
	const { QueryTypes } = require('sequelize');
	const [u] = await require('../../../databases/sq_publico').query('SELECT SUPERVISOR supervisor FROM cad_vend WHERE CODIGO = :c', { replacements: { c: v.codigo }, type: QueryTypes.SELECT });
	if (!u || String(u.supervisor || '').trim().toUpperCase() !== 'S') throw new ErroAcesso(acessoRestrito.MSG_SEM_ACESSO, 401);
	return [];
}

/** { email, senha } → { chave, empresas (quantas), demo }. Erros com status (401 sem acesso, 429, 503). */
async function entrar(email, senha, { ip = '' } = {}) {
	email = String(email || '').trim();
	senha = String(senha ?? '');
	if (!email || !senha) throw new ErroAcesso('Informe o e-mail e a senha do Acesso restrito.', 422);
	const demo = modoDemo(ip);
	const empresas = demo ? await conferirDemo(email, senha) : await acessoRestrito.listarEmpresas(email, senha);
	sessoes.set(email.toLowerCase(), { empresas, expira: Date.now() + VALIDADE_S * 1000 });
	const chave = jwt.sign({ t: TIPO, email, ...(demo ? { demo: true } : {}) }, process.env.SECRET, { expiresIn: VALIDADE_S });
	return { chave, empresas: empresas.length, demo };
}

/** E-mail da chave (header x-chave-monitor ou ?chave=), se for do monitor e estiver valendo; null se não. */
function lerChave(valor) {
	if (!valor || typeof valor !== 'string') return null;
	try {
		const d = jwt.verify(valor, process.env.SECRET);
		return d && d.t === TIPO && d.email ? d.email : null;
	} catch (e) {
		return null;
	}
}

/** Lista de empresas guardada na entrada (null: venceu ou a API reiniciou). */
function empresasDe(email) {
	const s = sessoes.get(String(email || '').toLowerCase());
	if (!s) return null;
	if (s.expira < Date.now()) { sessoes.delete(String(email).toLowerCase()); return null; }
	return s.empresas;
}

module.exports = { entrar, lerChave, empresasDe, modoDemo, ipLocal, ErroAcesso, TIPO, _sessoes: sessoes };
