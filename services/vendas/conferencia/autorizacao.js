const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const acesso = require('../colaborador_acesso');
const helper = require('../../../utils/helper.util');
const c = require('./comum');

/*
 * Autorização na hora por outro usuário (plano 3.6, decisão 6): quem tem a permissão digita usuário e senha na estação;
 * a API confere com as mesmas regras do login (tentativas erradas contam, bloqueio, senha vencida), confere a permissão
 * e devolve um token de 5 minutos, de uso único (xlog.conferencia_autorizacao), preso à permissão, ao operador e à
 * sessão (ou ao pedido, na abertura). A senha não é guardada nem volta.
 *
 * Só para as funções que o SAX Separação autoriza assim: 580.04 (abrir fora dos status) e 580.02 (encerrar sem separar
 * tudo). Digitar o código do produto (580.05) não usa autorização: é a permissão do próprio operador.
 */

const AUTORIZAVEIS = { '580.02': 'encerrar a separação sem separar todos os produtos', '580.04': 'abrir pedido fora dos status disponíveis para conferência' };
const VALIDADE_S = 300;
const TIPO = 'autorizacao_conferencia';

async function emitir(req, corpo = {}) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const permissao = c.texto(corpo.permissao);
	if (!AUTORIZAVEIS[permissao]) {
		throw new c.ErroConferencia(422, 'permissao_invalida', `A autorização na hora vale só para ${Object.keys(AUTORIZAVEIS).join(' e ')}.`);
	}
	const sessaoId = c.inteiro(corpo.sessao_id) || null;
	const pedido = c.inteiro(corpo.pedido) || null;
	if (!sessaoId && !pedido) throw new c.ErroConferencia(422, 'campos_invalidos', 'Informe a sessão (sessao_id) ou o pedido da autorização.');
	if (!c.texto(corpo.usuario)) throw new c.ErroConferencia(422, 'campos_invalidos', 'Informe o usuário que autoriza.');

	const v = await acesso.verificarLogin(corpo.usuario, corpo.senha, 'sax_separacao');
	if (!v.ok) throw new c.ErroConferencia(401, v.troca_senha ? 'senha_vencida' : 'login_invalido', v.mensagem || 'Usuário ou senha inválidos.');
	const autorizadorId = Number(v.codigo);
	if (!(await helper.verificarPermissao(permissao, autorizadorId))) {
		const nome = await c.nomePermissao(permissao);
		throw new c.ErroConferencia(403, 'sem_permissao', `O usuário ${c.texto(corpo.usuario)} não tem a permissão ${nome} (${permissao}) para autorizar.`, { permissao });
	}
	const apelido = await c.apelidoDe(autorizadorId);
	const jti = crypto.randomUUID();
	try {
		await c.executar(`INSERT INTO ${c.XLOG()}.conferencia_autorizacao (JTI, PERMISSAO, AUTORIZADOR_ID, AUTORIZADOR, USUARIO_ID, ORCAMENTO, SESSAO_ID, ESTACAO, CRIADA)
			VALUES (:jti, :permissao, :autorizador, :apelido, :usuario, :pedido, :sessao, :estacao, NOW())`, {
			jti, permissao, autorizador: autorizadorId, apelido: c.cortar(apelido, 20), usuario: Number(req.userId) || 0, pedido: pedido || 0, sessao: sessaoId || 0, estacao: c.estacao(req).estacao,
		});
	} catch (e) {
		if (c.tabelaNaoExiste(e)) throw new c.ErroConferencia(503, 'sem_script', 'Esta base ainda não tem a tabela das autorizações da conferência. Peça ao suporte para aplicar o script do banco (script_conferencia_api.sql).');
		throw e;
	}
	const token = jwt.sign({ tipo: TIPO, jti, permissao, autorizador_id: autorizadorId, usuario_id: Number(req.userId) || 0, sessao_id: sessaoId, pedido }, process.env.SECRET, { expiresIn: VALIDADE_S });
	return { autorizacao: token, validade_s: VALIDADE_S, autorizador: { codigo: autorizadorId, apelido } };
}

/**
 * Usa o token (uma vez) na transação: confere assinatura, validade, permissão, operador e sessão/pedido. Devolve o
 * autorizador { codigo, apelido } ou lança 403 autorizacao_invalida.
 */
async function consumir(t, token, { permissao, usuarioId, sessaoId = null, pedido = null }) {
	const invalida = (motivo) => new c.ErroConferencia(403, 'autorizacao_invalida', `A autorização para ${AUTORIZAVEIS[permissao] || permissao} não vale: ${motivo}. Peça a autorização de novo.`, { permissao });
	let d;
	try {
		d = jwt.verify(String(token || ''), process.env.SECRET);
	} catch (e) {
		throw invalida(e && e.name === 'TokenExpiredError' ? 'passaram mais de 5 minutos' : 'token inválido');
	}
	if (!d || d.tipo !== TIPO || d.permissao !== permissao) throw invalida('é de outra permissão');
	if (Number(d.usuario_id) !== Number(usuarioId)) throw invalida('foi pedida por outro usuário');
	if (sessaoId && d.sessao_id && Number(d.sessao_id) !== Number(sessaoId)) throw invalida('é de outra conferência');
	if (pedido && d.pedido && Number(d.pedido) !== Number(pedido)) throw invalida('é de outro pedido');
	if (!d.sessao_id && !d.pedido) throw invalida('sem sessão nem pedido');
	if (sessaoId && !d.sessao_id && Number(d.pedido) !== Number(pedido)) throw invalida('é de outro pedido');
	const n = await c.afetadas(`UPDATE ${c.XLOG()}.conferencia_autorizacao SET USADA = NOW(), SESSAO_ID = :sessao WHERE JTI = :jti AND USADA IS NULL`, { jti: d.jti, sessao: sessaoId || d.sessao_id || 0 }, t);
	if (n !== 1) throw invalida('já foi usada');
	return { codigo: Number(d.autorizador_id), apelido: await c.apelidoDe(d.autorizador_id, t) };
}

module.exports = { AUTORIZAVEIS, VALIDADE_S, emitir, consumir };
