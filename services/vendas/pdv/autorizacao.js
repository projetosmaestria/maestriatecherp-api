const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const acesso = require('../colaborador_acesso');
const helper = require('../../../utils/helper.util');
const c = require('../conferencia/comum');
const regras = require('./regras');

/*
 * Senha do supervisor no SAX PDV: sem a permissão, a tela pede usuário e senha de quem tem. A API confere com as
 * regras do login (tentativas, bloqueio, senha vencida) e a permissão do autorizador, e devolve um token de 5 minutos
 * e de uso único, preso à permissão, ao operador e à estação. A tabela é a mesma das autorizações da conferência
 * (xlog.conferencia_autorizacao, script_conferencia_api.sql). A senha não é guardada nem volta.
 */

const VALIDADE_S = 300;
const TIPO = 'autorizacao_pdv';

async function emitir(req, corpo = {}) {
	await c.exigirPermissao(req, '020.01', 'usar a Venda rápida (MaestriaTech PDV)');
	const permissao = c.texto(corpo.permissao);
	if (!regras.AUTORIZAVEIS[permissao]) {
		throw new regras.ErroPdv(422, 'permissao_invalida', `A senha do supervisor vale só para ${Object.keys(regras.AUTORIZAVEIS).join(', ')}.`);
	}
	if (!c.texto(corpo.usuario)) throw new regras.ErroPdv(422, 'campos_invalidos', 'Informe o usuário que autoriza.');
	const v = await acesso.verificarLogin(corpo.usuario, corpo.senha, 'sax_pdv');
	if (!v.ok) throw new regras.ErroPdv(401, v.troca_senha ? 'senha_vencida' : 'login_invalido', v.mensagem || 'Usuário ou senha inválidos.');
	const autorizadorId = Number(v.codigo);
	if (!(await helper.verificarPermissao(permissao, autorizadorId))) {
		const nome = await c.nomePermissao(permissao);
		throw new regras.ErroPdv(403, 'sem_permissao', `O usuário ${c.texto(corpo.usuario)} não tem a permissão ${nome} (${permissao}) para autorizar.`, { permissao });
	}
	const apelido = await c.apelidoDe(autorizadorId);
	const estacao = c.estacao(req).estacao;
	const jti = crypto.randomUUID();
	try {
		await c.executar(`INSERT INTO ${c.XLOG()}.conferencia_autorizacao (JTI, PERMISSAO, AUTORIZADOR_ID, AUTORIZADOR, USUARIO_ID, ORCAMENTO, SESSAO_ID, ESTACAO, CRIADA)
			VALUES (:jti, :permissao, :autorizador, :apelido, :usuario, 0, 0, :estacao, NOW())`, {
			jti, permissao, autorizador: autorizadorId, apelido: c.cortar(apelido, 20), usuario: Number(req.userId) || 0, estacao,
		});
	} catch (e) {
		if (c.tabelaNaoExiste(e)) throw new regras.ErroPdv(503, 'sem_script', 'Esta base ainda não tem a tabela das autorizações. Peça ao suporte para aplicar o script do banco (script_conferencia_api.sql).');
		throw e;
	}
	// Cancelar item e cancelar a venda em andamento não gravam nada: a autorização fica registrada e já é dada por usada
	if (permissao === '020.06' || permissao === '020.07') {
		await c.executar(`UPDATE ${c.XLOG()}.conferencia_autorizacao SET USADA = NOW() WHERE JTI = :jti`, { jti });
		return { autorizacao: null, usada: true, validade_s: 0, autorizador: { codigo: autorizadorId, apelido } };
	}
	const token = jwt.sign({ tipo: TIPO, jti, permissao, autorizador_id: autorizadorId, usuario_id: Number(req.userId) || 0, estacao }, process.env.SECRET, { expiresIn: VALIDADE_S });
	return { autorizacao: token, validade_s: VALIDADE_S, autorizador: { codigo: autorizadorId, apelido } };
}

/** Lê os tokens da venda sem usar (antes da gravação): Map permissão → { jti, autorizador_id }. 403 se algum não vale. */
function ler(req, tokens) {
	const lidas = new Map();
	const estacao = c.estacao(req).estacao;
	for (const token of tokens || []) {
		let d;
		try {
			d = jwt.verify(String(token || ''), process.env.SECRET);
		} catch (e) {
			const motivo = e && e.name === 'TokenExpiredError' ? 'passaram mais de 5 minutos' : 'token inválido';
			throw new regras.ErroPdv(403, 'autorizacao_invalida', `A senha do supervisor não vale mais: ${motivo}. Peça a autorização de novo.`);
		}
		if (!d || d.tipo !== TIPO || !regras.AUTORIZAVEIS[d.permissao]) throw new regras.ErroPdv(403, 'autorizacao_invalida', 'Autorização inválida. Peça de novo.');
		if (Number(d.usuario_id) !== Number(req.userId)) throw new regras.ErroPdv(403, 'autorizacao_invalida', 'A autorização foi pedida por outro operador. Peça de novo.', { permissao: d.permissao });
		if (c.texto(d.estacao) !== estacao) throw new regras.ErroPdv(403, 'autorizacao_invalida', 'A autorização é de outra estação. Peça de novo.', { permissao: d.permissao });
		lidas.set(d.permissao, { jti: d.jti, autorizador_id: Number(d.autorizador_id) });
	}
	return lidas;
}

/** Marca como usadas (na transação da venda). Uma já usada desfaz a venda: 403 autorizacao_invalida. */
async function consumir(t, lidas) {
	const autorizadores = [];
	for (const [permissao, a] of lidas) {
		const n = await c.afetadas(`UPDATE ${c.XLOG()}.conferencia_autorizacao SET USADA = NOW() WHERE JTI = :jti AND USADA IS NULL`, { jti: a.jti }, t);
		if (n !== 1) throw new regras.ErroPdv(403, 'autorizacao_invalida', `A autorização para ${regras.AUTORIZAVEIS[permissao]} já foi usada. Peça de novo.`, { permissao });
		autorizadores.push({ permissao, codigo: a.autorizador_id, apelido: await c.apelidoDe(a.autorizador_id, t) });
	}
	return autorizadores;
}

module.exports = { VALIDADE_S, emitir, ler, consumir };
