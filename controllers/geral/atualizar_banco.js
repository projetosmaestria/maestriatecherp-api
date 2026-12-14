const jwt = require('jsonwebtoken');
const atualizacao = require('../../services/geral/atualizar_banco');
const acessoRestrito = require('../../services/geral/acesso_restrito');

/*
 * Atualizar banco de dados de todas as empresas (services/geral/atualizar_banco.js), na tela do Acesso restrito que
 * lista as empresas para escolher (antes de entrar em uma: sem o JWT de empresa). O front chama pelo servidor dele:
 *
 *   POST /atualizar_banco/iniciar    { email, senha, cnpjs? } do Acesso restrito, conferidos na MaestriaTech (maestriaerp_app/empresas,
 *                                    que só aceita a equipe da Xkey nos grupos liberados); cnpjs = as empresas escolhidas
 *                                    (sem ela, todas); devolve a situação e a `chave`
 *   POST /atualizar_banco/verificar  { email, senha }: confere em segundo plano quantas versões faltam em cada banco
 *                                    (a tela não deixa marcar os em dia); devolve a situação e a `chave`
 *   GET  /atualizar_banco            situação, empresa a empresa, e a verificação (header x-chave-atualizacao)
 *   POST /atualizar_banco/parar      para depois do banco atual; { forcar: true } encerra na hora a atualização travada
 *                                    (libera iniciar outra) (header x-chave-atualizacao)
 *
 * A chave é um código assinado (12 horas) de quem iniciou: acompanhar e parar não pedem a senha de novo (a tela
 * consulta a cada 2 segundos, e a conferência da Xkey tem limite de tentativas). Cada início fica no log da API.
 */

const TIPO = 'atualizar_banco';
const VALIDADE = '12h';

const assinar = (email) => jwt.sign({ t: TIPO, email }, process.env.SECRET, { expiresIn: VALIDADE });

/** E-mail de quem iniciou, se a chave valer; null se não. */
function lerChave(req) {
	const chave = req.headers['x-chave-atualizacao'] || (req.body && req.body.chave) || (req.query && req.query.chave);
	if (!chave || typeof chave !== 'string') return null;
	try {
		const d = jwt.verify(chave, process.env.SECRET);
		return d && d.t === TIPO && d.email ? d.email : null;
	} catch (e) {
		return null;
	}
}

function semChave(req, res) {
	if (lerChave(req)) return false;
	res.status(401).json({ codigo: 'chave_invalida', message: 'Acesso vencido: entre de novo pelo Acesso restrito para acompanhar a atualização.' });
	return true;
}

function erro(res, e, contexto) {
	if (e && e.status) return res.status(e.status).json({ message: e.message });
	console.error(`[Atualizar banco] ${contexto}:`, e);
	return res.status(500).json({ message: 'Não foi possível concluir agora. Tente novamente.' });
}

module.exports.situacao = async function (req, res) {
	if (semChave(req, res)) return;
	res.json(atualizacao.situacao());
};

/**
 * Corpo do iniciar e do verificar: { email, senha, cnpjs?, remoto? }. `cnpjs` = empresas escolhidas (sem a lista, todas);
 * `remoto: true` = chamada da API central na API do cliente (servidor próprio), que atualiza pelo IP em vez de chamar
 * a API do cliente de novo. Devolve { dados } ou { erros }.
 */
function lerCorpo(req) {
	const b = req.body || {};
	const email = String(b.email || '').trim();
	const senha = String(b.senha ?? '');
	const erros = [];
	if (!email) erros.push('Informe o e-mail do Acesso restrito.');
	if (!senha) erros.push('Informe a senha do Acesso restrito.');
	const cnpjs = b.cnpjs === undefined || b.cnpjs === null ? null : b.cnpjs;
	if (cnpjs !== null && (!Array.isArray(cnpjs) || !cnpjs.length || cnpjs.length > 5000 || cnpjs.some((c) => typeof c !== 'string' && typeof c !== 'number'))) {
		erros.push('Escolha ao menos uma empresa para atualizar.');
	}
	if (erros.length) return { erros };
	return { dados: { email, senha, usuario: email, cnpjs: cnpjs ? cnpjs.map(String) : null, remoto: b.remoto === true } };
}

module.exports.iniciar = async function (req, res) {
	try {
		const { dados, erros } = lerCorpo(req);
		if (erros) return res.status(422).json({ message: erros.join(' '), erros });
		// A conferência do e-mail e da senha na Xkey é a primeira coisa do iniciar (401 sem acesso)
		const r = await atualizacao.iniciar(dados);
		console.log(`[Atualizar banco] Iniciada por ${dados.email}${dados.remoto ? ' (pela API central)' : ''}: ${r.contadores.empresas} empresa(s), até a versão ${r.ultima_versao}`);
		res.status(202).json({ ...r, chave: assinar(dados.email) });
	} catch (e) {
		erro(res, e, 'Iniciar');
	}
};

/** POST /atualizar_banco/verificar { email, senha, cnpjs?, remoto? }: confere em segundo plano o que falta em cada banco (não executa nada). */
module.exports.verificar = async function (req, res) {
	try {
		const { dados, erros } = lerCorpo(req);
		if (erros) return res.status(422).json({ message: erros.join(' '), erros });
		const r = await atualizacao.verificar(dados);
		res.status(202).json({ ...r, chave: assinar(dados.email) });
	} catch (e) {
		erro(res, e, 'Verificar');
	}
};

module.exports.parar = async function (req, res) {
	if (semChave(req, res)) return;
	try {
		const forcar = !!(req.body && (req.body.forcar === true || req.body.forcar === 'S'));
		const r = atualizacao.parar({ forcar, usuario: lerChave(req) });
		console.log(`[Atualizar banco] Parada${forcar ? ' forçada' : ''} pedida por ${lerChave(req)}`);
		res.json(r);
	} catch (e) {
		erro(res, e, 'Parar');
	}
};

module.exports._teste = { assinar, lerChave };

/* ---------- Backup de banco de dados (services/geral/backup_banco.js), com a mesma chave do Acesso restrito ---------- */
const backup = require('../../services/geral/backup_banco');

/** Erro do backup: o 409 de banco ocupado leva também `ocupado` (quem está fazendo o backup). */
function erroBackup(res, e, contexto) {
	if (e && e.status) return res.status(e.status).json({ message: e.message, ...(e.dados || {}) });
	return erro(res, e, contexto);
}

/** GET /atualizar_banco/backup: o último backup de quem pede e os dos outros usuários em andamento (header x-chave-atualizacao). */
module.exports.backupSituacao = async function (req, res) {
	if (semChave(req, res)) return;
	res.json(backup.situacao(lerChave(req)));
};

/**
 * POST /atualizar_banco/backup/acesso { email, senha }: confere o acesso na Xkey e devolve a chave e a situação, para a
 * tela mostrar os backups em andamento antes de pedir um.
 */
module.exports.backupAcesso = async function (req, res) {
	try {
		const b = req.body || {};
		const email = String(b.email || '').trim();
		const senha = String(b.senha ?? '');
		if (!email || !senha) return res.status(422).json({ message: 'Informe o e-mail e a senha do Acesso restrito.' });
		await acessoRestrito.listarEmpresas(email, senha);
		res.json({ ...backup.situacao(email), chave: assinar(email) });
	} catch (e) {
		erroBackup(res, e, 'Backup: acesso');
	}
};

/**
 * POST /atualizar_banco/backup/iniciar { email, senha, cnpj, xlog?, remoto? }: começa a gerar no servidor o backup de uma
 * empresa da lista do Acesso restrito e devolve a situação, a chave (acompanhar e cancelar) e o código do download.
 */
module.exports.backupIniciar = async function (req, res) {
	try {
		const b = req.body || {};
		const email = String(b.email || '').trim();
		const senha = String(b.senha ?? '');
		const cnpj = typeof b.cnpj === 'string' || typeof b.cnpj === 'number' ? String(b.cnpj).trim() : '';
		const erros = [];
		if (!email) erros.push('Informe o e-mail do Acesso restrito.');
		if (!senha) erros.push('Informe a senha do Acesso restrito.');
		if (!cnpj) erros.push('Escolha a empresa do backup.');
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });
		// Sem o campo, o backup inclui o _xlog (como o Utilitário); a tela manda a escolha de quem pede
		const { situacao, codigo } = await backup.iniciar({ email, senha, cnpj, remoto: b.remoto === true, xlog: b.xlog !== false });
		console.log(`[Backup de banco] Pedido por ${email}${b.remoto === true ? ' (pela API central)' : ''}: ${situacao.nome} (${situacao.prefixo})`);
		res.status(202).json({ ...situacao, codigo, chave: assinar(email) });
	} catch (e) {
		erroBackup(res, e, 'Backup: iniciar');
	}
};

/** POST /atualizar_banco/backup/cancelar (header x-chave-atualizacao): cancela o backup de quem pede. */
module.exports.backupCancelar = async function (req, res) {
	if (semChave(req, res)) return;
	try {
		const r = backup.cancelar(lerChave(req));
		console.log(`[Backup de banco] Cancelado por ${lerChave(req)}`);
		res.json(r);
	} catch (e) {
		erroBackup(res, e, 'Backup: cancelar');
	}
};

/**
 * GET /atualizar_banco/backup/download/:codigo: o .zip gerado no servidor, aberto num iframe oculto da tela; apagado
 * do servidor quando o envio termina. Sem código válido, responde uma página que avisa a tela (postMessage).
 */
module.exports.backupDownload = async function (req, res) {
	try {
		await backup.baixar(String(req.params.codigo || ''), res);
	} catch (e) {
		if (res.headersSent) return;
		const mensagem = e && e.status ? e.message : 'Não foi possível baixar o backup.';
		if (!(e && e.status)) console.error('[Backup de banco] Download:', e);
		const json = JSON.stringify({ backupErro: mensagem }).replace(/</g, '\\u003c');
		res.status(e && e.status ? e.status : 500).type('html')
			.send(`<!doctype html><meta charset="utf-8"><script>parent.postMessage(${json}, '*');</script>${mensagem.replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))}`);
	}
};
