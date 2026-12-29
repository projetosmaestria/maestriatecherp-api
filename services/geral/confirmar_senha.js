const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Pede a senha de novo, no meio da sessão, antes de uma ação sensível (ex.: mostrar o token de integração). Confere a
 * mesma senha com que a pessoa entrou:
 *   acesso restrito        e-mail da sessão + senha na Xkey (services/geral/acesso_restrito.js)
 *   login pela conta Xkey  e-mail da sessão + senha na Xkey, e o usuário precisa ser o mesmo (services/geral/login_xkey.js)
 *   usuário e senha        a senha do colaborador, com as regras e o bloqueio do login (services/vendas/colaborador_acesso.js)
 * 5 senhas erradas em 15 minutos param as tentativas do usuário, mesmo na base sem bloqueio por senha errada.
 *
 * Nunca responde 401: para o front, 401 é sessão expirada.
 */

const LIMITE = 5;
const JANELA_MS = 15 * 60000;
const MSG_ERRADA = 'Senha incorreta. Digite a mesma senha que você usou para entrar no sistema.';

class ErroSenha extends Error {
	constructor(status, mensagem) {
		super(mensagem);
		this.status = status;
	}
}

const erradas = bancoEmpresa.porEmpresa(() => new Map());
const quemE = (req) => (req.restrito ? `r:${String(req.restritoUsuario || '').toLowerCase()}` : `u:${Number(req.userId) || 0}`);

function recentes(chave) {
	const lista = (erradas().get(chave) || []).filter((em) => Date.now() - em < JANELA_MS);
	if (lista.length) erradas().set(chave, lista); else erradas().delete(chave);
	return lista;
}

/** Erro da Xkey: senha errada vira 422; limite de tentativas e Xkey fora do ar seguem como vieram. */
async function naXkey(conferir) {
	try {
		return await conferir();
	} catch (erro) {
		if (!erro.status) throw erro;
		if (erro.status === 401) return null;
		throw new ErroSenha(erro.status, erro.message);
	}
}

/** Devolve '' quando a senha confere, ou a mensagem da recusa. */
async function conferir(req, senha) {
	if (req.restrito) {
		if (!req.restritoUsuario) throw new ErroSenha(409, 'Saia e entre de novo pelo Acesso restrito para continuar.');
		return (await naXkey(() => require('./acesso_restrito').listarEmpresas(req.restritoUsuario, senha))) ? '' : MSG_ERRADA;
	}
	if (req.xkey && req.xkey.email) {
		const r = await naXkey(() => require('./login_xkey').conferirXkey(req.xkey.email, senha));
		return r && Number(r.usuario.id) === Number(req.xkey.id) ? '' : MSG_ERRADA;
	}
	const publico = require('../../databases/sq_publico');
	const [u] = await publico.query('SELECT TRIM(APELIDO) AS apelido FROM cad_vend WHERE CODIGO = :codigo', { replacements: { codigo: req.userId }, type: QueryTypes.SELECT });
	if (!u) return MSG_ERRADA;
	const r = await require('../vendas/colaborador_acesso').verificarLogin(u.apelido, senha, 'saxweb');
	if (r && r.ok) return Number(r.codigo) === Number(req.userId) ? '' : MSG_ERRADA;
	return (r && r.mensagem) || MSG_ERRADA;
}

/** Confere a senha do usuário da requisição. Lança ErroSenha (422 senha errada ou vazia, 429 muitas tentativas). */
async function confirmar(req, senha) {
	const digitada = typeof senha === 'string' ? senha : '';
	if (!digitada) throw new ErroSenha(422, 'Digite a sua senha.');
	const chave = quemE(req);
	const antes = recentes(chave);
	if (antes.length >= LIMITE) throw new ErroSenha(429, 'Muitas senhas erradas. Aguarde 15 minutos e tente de novo.');
	// Conta a tentativa antes de conferir: chamadas ao mesmo tempo não passam do limite
	const tentativa = Date.now();
	erradas().set(chave, [...antes, tentativa]);
	let recusa;
	try {
		recusa = await conferir(req, digitada);
	} catch (erro) {
		// Não deu para conferir (Xkey ou banco fora do ar): não conta como senha errada
		const lista = recentes(chave);
		const i = lista.indexOf(tentativa);
		if (i >= 0) lista.splice(i, 1);
		throw erro;
	}
	if (recusa) throw new ErroSenha(422, recusa);
	erradas().delete(chave);
}

module.exports = { confirmar, ErroSenha, LIMITE };
