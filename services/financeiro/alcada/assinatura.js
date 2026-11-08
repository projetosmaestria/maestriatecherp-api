const crypto = require('crypto');
const b = require('../baixa/banco');
const { ErroAlcada, agoraTexto } = require('./motor');

/*
 * Assinatura das decisões no aplicativo (decisão 11 da proposta de alçadas, 08/11/2026):
 * - cada aparelho do usuário tem um PIN de 6 dígitos, guardado só como scrypt + sal (principal.app_dispositivo);
 *   a biometria do aparelho só destrava o PIN guardado no armazenamento seguro do próprio aplicativo;
 * - antes de decidir, o aplicativo pede um código de uso único (POST /alcadas/desafio) para a ação e os títulos, válido
 *   por 2 minutos, e manda o PIN junto com a decisão; o servidor confere o PIN, a ação, os títulos e a validade, e
 *   queima o código (não serve duas vezes);
 * - 5 PINs errados seguidos bloqueiam o aparelho por 15 minutos; o PIN esquecido é redefinido com a senha do login.
 * A conferência roda em transação própria, antes da decisão: tentativa errada e código queimado ficam gravados mesmo
 * se a decisão falhar depois.
 */

const PRI = b.PRI;
const FIN = b.FIN;
const PUB = b.PUB;
const VALIDADE_DESAFIO_MIN = 2;
const LIMITE_ERROS = 5;
const BLOQUEIO_MIN = 15;
const PINS_FRACOS = new Set(['000000', '111111', '222222', '333333', '444444', '555555', '666666', '777777', '888888', '999999', '123456', '654321', '012345', '543210']);

const hashPin = (pin, sal) => crypto.scryptSync(String(pin), sal, 32).toString('hex');
const somarMinutos = (texto, min) => {
	const d = new Date(texto.replace(' ', 'T'));
	d.setTime(d.getTime() + min * 60000);
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const idValido = (v) => /^[A-Za-z0-9_-]{8,64}$/.test(String(v || ''));
const listaTitulos = (codigos) => [...new Set((codigos || []).map(Number).filter((c) => c > 0))].sort((x, y) => x - y);

async function lerDispositivo(usuarioId, dispositivoId, t = null, travar = false) {
	const [d] = await b.consultar(`SELECT ID AS id, DISPOSITIVO_ID AS dispositivo_id, NOME AS nome, PLATAFORMA AS plataforma, PUSH_TOKEN AS push_token,
			PIN_HASH AS pin_hash, PIN_SAL AS pin_sal, TENTATIVAS AS tentativas, DATE_FORMAT(BLOQUEADO_ATE, '%Y-%m-%d %H:%i:%s') AS bloqueado_ate, ATIVO AS ativo
		FROM ${PRI()}.app_dispositivo WHERE USUARIO_ID = :u AND DISPOSITIVO_ID = :d${travar ? ' FOR UPDATE' : ''}`, { u: usuarioId, d: dispositivoId }, t);
	return d || null;
}

/** Confere a senha do login do próprio usuário (mesmas regras e tentativas do login). */
async function conferirSenhaLogin(usuarioId, senha) {
	const acesso = require('../../vendas/colaborador_acesso');
	const [u] = await b.consultar(`SELECT TRIM(APELIDO) AS apelido FROM ${PUB()}.cad_vend WHERE CODIGO = :u`, { u: usuarioId });
	if (!u) return false;
	const r = await acesso.verificarLogin(u.apelido, senha, 'app');
	return !!r && r.ok && Number(r.codigo) === Number(usuarioId);
}

/**
 * Cadastra/atualiza o aparelho do usuário: { dispositivo_id, nome, plataforma, push_token?, pin?, pin_atual?, senha? }.
 * Trocar um PIN existente pede o PIN atual ou a senha do login (PIN esquecido).
 */
async function registrarDispositivo(usuarioId, dados) {
	const d = dados || {};
	if (!idValido(d.dispositivo_id)) throw new ErroAlcada(422, 'Identificador do aparelho inválido.');
	const agora = agoraTexto();
	const atual = await lerDispositivo(usuarioId, d.dispositivo_id);
	const campos = {
		NOME: String(d.nome || (atual && atual.nome) || '').slice(0, 120),
		PLATAFORMA: ['android', 'ios'].includes(String(d.plataforma || '').toLowerCase()) ? String(d.plataforma).toLowerCase() : ((atual && atual.plataforma) || ''),
		PUSH_TOKEN: d.push_token !== undefined ? String(d.push_token || '').slice(0, 255) : ((atual && atual.push_token) || ''),
	};
	if (d.pin !== undefined && d.pin !== null && d.pin !== '') {
		const pin = String(d.pin);
		if (!/^\d{6}$/.test(pin)) throw new ErroAlcada(422, 'O PIN deve ter 6 números.');
		if (PINS_FRACOS.has(pin)) throw new ErroAlcada(422, 'Escolha um PIN menos óbvio (sem números repetidos ou em sequência).');
		if (atual && atual.pin_hash) {
			const pinOk = d.pin_atual && crypto.timingSafeEqual(Buffer.from(hashPin(d.pin_atual, atual.pin_sal), 'hex'), Buffer.from(atual.pin_hash, 'hex'));
			if (!pinOk && !(d.senha && await conferirSenhaLogin(usuarioId, d.senha))) {
				throw new ErroAlcada(403, 'Para trocar o PIN, informe o PIN atual ou a senha do login.');
			}
		}
		campos.PIN_SAL = crypto.randomBytes(16).toString('hex');
		campos.PIN_HASH = hashPin(pin, campos.PIN_SAL);
		campos.TENTATIVAS = 0;
		campos.BLOQUEADO_ATE = null;
	}
	if (atual) {
		await b.executar(`UPDATE ${PRI()}.app_dispositivo SET ${Object.keys(campos).map((c) => `${c} = :${c}`).join(', ')}, ATIVO = 'S', ULTIMO_USO = :agora WHERE ID = :id`,
			{ ...campos, agora, id: atual.id });
	} else {
		await b.inserir(`INSERT INTO ${PRI()}.app_dispositivo (USUARIO_ID, DISPOSITIVO_ID, ${Object.keys(campos).join(', ')}, CRIADO_EM, ULTIMO_USO)
			VALUES (:u, :d, ${Object.keys(campos).map((c) => `:${c}`).join(', ')}, :agora, :agora)`, { ...campos, u: usuarioId, d: d.dispositivo_id, agora });
	}
	const depois = await lerDispositivo(usuarioId, d.dispositivo_id);
	return { dispositivo_id: depois.dispositivo_id, nome: depois.nome, plataforma: depois.plataforma, tem_pin: !!depois.pin_hash, push: !!depois.push_token };
}

/** Desliga o aparelho (sai do push e do PIN), ex.: ao sair do aplicativo. */
async function removerDispositivo(usuarioId, dispositivoId) {
	await b.executar(`UPDATE ${PRI()}.app_dispositivo SET ATIVO = 'N', PUSH_TOKEN = '', PIN_HASH = '', PIN_SAL = '' WHERE USUARIO_ID = :u AND DISPOSITIVO_ID = :d`,
		{ u: usuarioId, d: dispositivoId });
}

/** Código de uso único para a ação nos títulos: { desafio_id, nonce, expira_em }. */
async function criarDesafio(usuarioId, { dispositivo_id: dispositivoId, acao, titulos }) {
	if (!['aprovar', 'reprovar', 'pendente', 'lote'].includes(acao)) throw new ErroAlcada(422, 'Ação inválida para assinatura.');
	const lista = listaTitulos(titulos);
	if (!lista.length) throw new ErroAlcada(422, 'Informe os títulos.');
	if (lista.length > 200) throw new ErroAlcada(422, 'No máximo 200 títulos por vez.');
	const disp = await lerDispositivo(usuarioId, dispositivoId);
	if (!disp || disp.ativo !== 'S' || !disp.pin_hash) throw new ErroAlcada(409, 'Cadastre o PIN de assinatura neste aparelho antes de decidir.', { codigo: 'sem_pin' });
	const agora = agoraTexto();
	if (disp.bloqueado_ate && disp.bloqueado_ate > agora) throw new ErroAlcada(423, `PIN bloqueado por tentativas erradas até ${disp.bloqueado_ate.slice(11, 16)}.`, { codigo: 'pin_bloqueado' });
	const nonce = crypto.randomBytes(32).toString('hex');
	const expira = somarMinutos(agora, VALIDADE_DESAFIO_MIN);
	const id = await b.inserir(`INSERT INTO ${FIN()}.aprovacao_desafio (USUARIO_ID, DISPOSITIVO_ID, NONCE, ACAO, TITULOS, CRIADO_EM, EXPIRA_EM)
		VALUES (:u, :d, :n, :a, :t, :agora, :expira)`, { u: usuarioId, d: dispositivoId, n: nonce, a: acao, t: lista.join(','), agora, expira });
	return { desafio_id: id, nonce, expira_em: expira };
}

/**
 * Confere a assinatura e queima o código. dados: { desafio_id, dispositivo_id, pin }. Devolve o texto gravado na trilha.
 * Roda em transação própria (a tentativa errada fica registrada).
 */
async function conferir(usuarioId, dados, acao, titulos) {
	const d = dados || {};
	const lista = listaTitulos(titulos);
	return b.emTransacao(null, async (t) => {
		const [des] = await b.consultar(`SELECT ID AS id, USUARIO_ID AS usuario, DISPOSITIVO_ID AS dispositivo, NONCE AS nonce, ACAO AS acao, TITULOS AS titulos,
				DATE_FORMAT(EXPIRA_EM, '%Y-%m-%d %H:%i:%s') AS expira, USADO_EM AS usado
			FROM ${FIN()}.aprovacao_desafio WHERE ID = :id FOR UPDATE`, { id: Number(d.desafio_id) || 0 }, t);
		const agora = agoraTexto();
		if (!des || Number(des.usuario) !== Number(usuarioId) || des.dispositivo !== d.dispositivo_id) throw new ErroAlcada(401, 'Assinatura inválida: peça um novo código.', { codigo: 'assinatura_invalida' });
		if (des.usado) throw new ErroAlcada(401, 'Este código de assinatura já foi usado: peça um novo.', { codigo: 'assinatura_usada' });
		if (des.expira < agora) throw new ErroAlcada(401, 'O código de assinatura expirou: peça um novo.', { codigo: 'assinatura_expirada' });
		if (des.acao !== acao || des.titulos !== lista.join(',')) throw new ErroAlcada(401, 'A assinatura não corresponde a esta ação ou a estes títulos.', { codigo: 'assinatura_divergente' });
		const disp = await lerDispositivo(usuarioId, d.dispositivo_id, t, true);
		if (!disp || disp.ativo !== 'S' || !disp.pin_hash) throw new ErroAlcada(409, 'Cadastre o PIN de assinatura neste aparelho.', { codigo: 'sem_pin' });
		if (disp.bloqueado_ate && disp.bloqueado_ate > agora) throw new ErroAlcada(423, `PIN bloqueado por tentativas erradas até ${disp.bloqueado_ate.slice(11, 16)}.`, { codigo: 'pin_bloqueado' });
		await b.executar(`UPDATE ${FIN()}.aprovacao_desafio SET USADO_EM = :a WHERE ID = :id`, { a: agora, id: des.id }, t);
		const certo = /^\d{6}$/.test(String(d.pin || ''))
			&& crypto.timingSafeEqual(Buffer.from(hashPin(d.pin, disp.pin_sal), 'hex'), Buffer.from(disp.pin_hash, 'hex'));
		if (!certo) {
			const tentativas = Number(disp.tentativas) + 1;
			const bloquear = tentativas >= LIMITE_ERROS;
			await b.executar(`UPDATE ${PRI()}.app_dispositivo SET TENTATIVAS = :n, BLOQUEADO_ATE = :ate WHERE ID = :id`,
				{ n: bloquear ? 0 : tentativas, ate: bloquear ? somarMinutos(agora, BLOQUEIO_MIN) : null, id: disp.id }, t);
			return { erro: bloquear ? `PIN incorreto. Aparelho bloqueado por ${BLOQUEIO_MIN} minutos.` : `PIN incorreto. ${LIMITE_ERROS - tentativas} tentativa(s) restante(s).` };
		}
		await b.executar(`UPDATE ${PRI()}.app_dispositivo SET TENTATIVAS = 0, BLOQUEADO_ATE = NULL, ULTIMO_USO = :a WHERE ID = :id`, { a: agora, id: disp.id }, t);
		const prova = crypto.createHash('sha256').update(`${des.nonce}|${acao}|${lista.join(',')}|${usuarioId}`).digest('hex');
		return { assinatura: `PIN|${disp.dispositivo_id}|${des.id}|${prova}`, dispositivo: `${disp.nome || ''} (${disp.plataforma || 'app'})`.trim() };
	}).then((r) => {
		// O erro de PIN sai depois do commit (a tentativa errada e o código queimado ficam gravados)
		if (r.erro) throw new ErroAlcada(401, r.erro, { codigo: 'pin_incorreto' });
		return r;
	});
}

module.exports = { registrarDispositivo, removerDispositivo, criarDesafio, conferir, lerDispositivo, _internos: { hashPin, listaTitulos } };
