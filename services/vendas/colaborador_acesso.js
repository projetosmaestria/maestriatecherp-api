const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const senhas = require('../../utils/senha_sax');
const parametrosCliente = require('../../utils/parametros_cliente');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { temColuna } = require('../ppcp/roteiro');
const acessoContador = require('../geral/acesso_contador');

/*
 * Regras de acesso dos colaboradores, iguais às do SAX desktop (u_login.pas, uUsuarioUtils.pas, ALTERARSENHA.pas),
 * para o login do SAX Web e do aplicativo (POST /auth) e para as trocas de senha:
 *
 *   - senha gravada em SHA-256 ou no MD5 antigo do desktop (só aceito; o desktop também não regrava no login);
 *   - colaborador inativo, sem "Acesso ao sistema" ou bloqueado no cadastro (BLOQUEADO) não entra;
 *   - Parâmetros do sistema "Bloquear o acesso após 5 senhas erradas" (BLOQUEAR_ACESSO_SENHA_ERRADA): cada senha
 *     errada soma TENTATIVAS_SENHA_ERRADA; na 5ª grava DATA_BLOQUEIO_SENHA_ERRADA e o acesso fica bloqueado por
 *     60 minutos; a senha certa (fora do bloqueio) zera a contagem;
 *   - senha vencida: "Exigir troca de senha a cada (dias)" (EXIGIR_TROCA_SENHA_DIAS) contado de ULT_SENHA, e a
 *     senha em branco (colaborador novo, que o desktop grava já vencida) — o login responde troca_senha = true e
 *     a troca é feita por POST /auth/trocar_senha antes de entrar;
 *   - "Exigir senhas fortes" (ATIVAR_SENHAS_FORTES) na senha nova; a troca grava SHA-256, ULT_SENHA = hoje e
 *     zera as tentativas;
 *   - "Trocar a senha no próximo acesso" (cad_vend.TROCAR_SENHA = 'S', marcada pelo supervisor ao definir a senha
 *     em Mais ações > Alterar senha): o login pede a troca (motivo 'definida') até o próprio colaborador trocar.
 *     Coluna do SAX Web (script_trocar_senha.sql); sem ela na base, a marca é ignorada e não é gravada.
 */

const LIMITE_TENTATIVAS = 5;
const MINUTOS_BLOQUEIO = 60;

const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements) => publico.query(sql, { replacements });
const sim = (v) => String(v || '').trim().toUpperCase() === 'S';

async function parametros() {
	const p = await parametrosCliente.sistema().catch(() => ({}));
	return {
		bloquearErradas: sim(p.BLOQUEAR_ACESSO_SENHA_ERRADA),
		diasTroca: Number(p.EXIGIR_TROCA_SENHA_DIAS) || 0,
		forte: sim(p.ATIVAR_SENHAS_FORTES),
		expiraSenha: Number(p.EXPIRA_SENHA) || 0,
	};
}

const COLUNAS = `CODIGO codigo, APELIDO apelido, SENHA senha, ATIVO ativo, ACESSO acesso, BLOQUEADO bloqueado,
	IF(ULT_SENHA > '1900-01-01', DATE_FORMAT(ULT_SENHA, '%Y-%m-%d'), NULL) ult_senha,
	COALESCE(TENTATIVAS_SENHA_ERRADA, 0) tentativas,
	IF(DATA_BLOQUEIO_SENHA_ERRADA IS NULL, NULL, TIMESTAMPDIFF(MINUTE, DATA_BLOQUEIO_SENHA_ERRADA, NOW())) minutos_bloqueio,
	DATEDIFF(CURDATE(), IF(ULT_SENHA > '1900-01-01', ULT_SENHA, '1900-01-01')) dias_senha`;

/** Base com a coluna TROCAR_SENHA (script_trocar_senha.sql)? Consulta guardada por 5 minutos. */
const temMarcaTroca = () => temColuna(`${bancoEmpresa.banco('publico')}.cad_vend`, 'TROCAR_SENHA');

async function colunas() {
	return `${COLUNAS}, ${(await temMarcaTroca()) ? 'COALESCE(TROCAR_SENHA, \'N\')' : '\'N\''} trocar_senha`;
}

/** Colaboradores com o apelido (o MySQL compara sem diferenciar maiúsculas, como no desktop), ativos e com acesso. */
async function porApelido(apelido) {
	return consultar(`SELECT ${await colunas()} FROM cad_vend WHERE APELIDO = :apelido AND ATIVO = 'S' AND ACESSO = 'S' ORDER BY CODIGO`, { apelido: String(apelido || '').trim() });
}

async function porCodigo(codigo) {
	const [linha] = await consultar(`SELECT ${await colunas()} FROM cad_vend WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
	return linha || null;
}

/** Bloqueio por senhas erradas ainda valendo? Passados os 60 minutos, zera a contagem (como validaUsuarioBloqueado). */
async function bloqueioTentativas(u, p) {
	if (!p.bloquearErradas || !u || Number(u.tentativas) < LIMITE_TENTATIVAS) return null;
	const minutos = u.minutos_bloqueio === null ? MINUTOS_BLOQUEIO + 1 : Number(u.minutos_bloqueio);
	if (minutos > MINUTOS_BLOQUEIO) {
		await zerarTentativas(u.codigo);
		return null;
	}
	return `O usuário está bloqueado por tentativas incorretas de acesso! Aguarde ${MINUTOS_BLOQUEIO - minutos} minuto(s) para tentar novamente ou peça a um supervisor para desbloquear.`;
}

function zerarTentativas(codigo) {
	return executar('UPDATE cad_vend SET TENTATIVAS_SENHA_ERRADA = 0, DATA_BLOQUEIO_SENHA_ERRADA = NULL WHERE CODIGO = :codigo', { codigo });
}

/** Senha errada: soma a tentativa e, na 5ª, bloqueia (setSenhaErrada + setDataBloqueioSenha). Devolve a mensagem. */
async function registrarSenhaErrada(u, p) {
	const invalido = 'Usuário ou senha inválidos.';
	if (!u || !p.bloquearErradas) return invalido;
	await executar('UPDATE cad_vend SET TENTATIVAS_SENHA_ERRADA = COALESCE(TENTATIVAS_SENHA_ERRADA, 0) + 1 WHERE CODIGO = :codigo', { codigo: u.codigo });
	const restantes = Math.max(0, LIMITE_TENTATIVAS - (Number(u.tentativas) + 1));
	if (restantes === 0) {
		await executar('UPDATE cad_vend SET DATA_BLOQUEIO_SENHA_ERRADA = NOW() WHERE CODIGO = :codigo', { codigo: u.codigo });
		return `${invalido} Usuário bloqueado por ${MINUTOS_BLOQUEIO} minutos.`;
	}
	return `${invalido} ${restantes} tentativa(s) restante(s).`;
}

/**
 * Texto da troca obrigatória conforme quem chama: o SAX Web mostra os campos de criar a senha logo abaixo do aviso;
 * o aplicativo (e o desktop) ainda não têm essa tela, então a senha é criada no login do SAX Web.
 */
function mensagemTroca(motivo, origem) {
	if (String(origem || '').toLowerCase() === 'saxweb') {
		if (motivo === 'inicial') return 'Primeiro acesso: crie a sua senha nos campos abaixo. Depois de gravar, entre com ela.';
		if (motivo === 'definida') return 'A sua senha foi definida por um supervisor: informe a senha que recebeu e crie uma senha nova nos campos abaixo.';
		return 'A sua senha expirou: informe a senha atual e crie uma senha nova nos campos abaixo.';
	}
	if (motivo === 'inicial') return 'Primeiro acesso: crie a sua senha na tela de login do MaestriaTech e depois entre aqui com ela.';
	if (motivo === 'definida') return 'A sua senha foi definida por um supervisor: crie uma senha nova na tela de login do MaestriaTech e depois entre aqui com ela.';
	return 'A sua senha expirou: crie uma senha nova na tela de login do MaestriaTech e depois entre aqui com ela.';
}

/**
 * Senha em branco (primeiro acesso), marcada pelo supervisor para trocar no próximo acesso ou vencida pelo prazo
 * do parâmetro (isSenhaUsuarioExpirada).
 */
function motivoTroca(u, senhaDigitada, p) {
	if (!String(senhaDigitada ?? '')) return 'inicial';
	if (sim(u.trocar_senha)) return 'definida';
	if (p.diasTroca > 0 && Number(u.dias_senha) > p.diasTroca) return 'vencida';
	return null;
}

/**
 * Login: { ok, codigo } ou { ok: false, mensagem } — com troca_senha = true quando a senha está certa mas precisa
 * ser trocada antes de entrar. origem = 'saxweb' quando quem chama é o login do SAX Web, que já mostra a tela de
 * criar a senha (a mensagem orienta a criar ali); o aplicativo e outros chamadores recebem a orientação de ir ao SAX Web.
 */
async function verificarLogin(apelido, senha, origem = '') {
	const p = await parametros();
	const digitada = String(senha ?? '');
	const candidatos = await porApelido(apelido);
	// XKEYSTI sem senha só entra no modo de desenvolvimento do desktop
	if (!candidatos.length || (String(apelido || '').trim().toUpperCase() === 'XKEYSTI' && !digitada)) {
		return { ok: false, mensagem: 'Usuário ou senha inválidos.' };
	}
	// Apelido repetido em cadastros antigos: vale o que tiver a senha certa
	const usuario = candidatos.find((u) => senhas.confere(digitada, u.senha));
	const alvo = usuario || candidatos[0];

	const bloqueio = await bloqueioTentativas(alvo, p);
	if (bloqueio) return { ok: false, mensagem: bloqueio };
	if (!usuario) return { ok: false, mensagem: await registrarSenhaErrada(alvo, p) };

	if (sim(usuario.bloqueado)) {
		return { ok: false, mensagem: 'Este usuário está bloqueado no cadastro de colaboradores. Procure um supervisor.' };
	}
	if ((await acessoContador.lerAgora(usuario.codigo)).contador) return { ok: false, mensagem: acessoContador.MSG_LOGIN };
	const motivo = motivoTroca(usuario, digitada, p);
	if (motivo) {
		return {
			ok: false, troca_senha: true, motivo, regra_forte: p.forte, apelido: usuario.apelido,
			mensagem: mensagemTroca(motivo, origem),
		};
	}
	if (Number(usuario.tentativas) > 0) await zerarTentativas(usuario.codigo);
	return { ok: true, codigo: usuario.codigo };
}

/**
 * Grava a senha nova (SHA-256), a data da troca e zera as tentativas; registra no log de alterações.
 * trocarNoProximo: true quando o supervisor define a senha e pede a troca no próximo acesso; nas trocas feitas
 * pelo próprio colaborador vai false (a marca é apagada). Sem a coluna na base, a marca não é gravada.
 */
async function gravarSenha(req, codigo, senhaNova, descricao, trocarNoProximo = false, marcaAntes = 'N') {
	const comMarca = await temMarcaTroca();
	const marca = trocarNoProximo ? 'S' : 'N';
	await executar(`UPDATE cad_vend SET SENHA = :senha, ULT_SENHA = CURDATE(), TENTATIVAS_SENHA_ERRADA = 0, DATA_BLOQUEIO_SENHA_ERRADA = NULL
		${comMarca ? ', TROCAR_SENHA = :marca' : ''} WHERE CODIGO = :codigo`, { senha: senhas.sha256(senhaNova), marca, codigo });
	// A senha nunca vai para o log: só o registro de que foi alterada
	const antes = { senha: 'anterior' };
	const depois = { senha: 'alterada' };
	if (comMarca && (sim(marcaAntes) ? 'S' : 'N') !== marca) {
		antes.trocar_senha = sim(marcaAntes) ? 'S' : 'N';
		depois.trocar_senha = marca;
	}
	await auditoria.registrar(req, {
		tabela: 'cad_vend', entidade: 'Colaborador', registroId: codigo, acao: 'A', antes, depois,
		rotulos: { senha: 'Senha', trocar_senha: 'Trocar a senha no próximo acesso' }, descricao,
	});
}

function validarNova(senhaNova, p) {
	const pendencias = senhas.pendenciasSenha(senhaNova, p.forte);
	return pendencias.length ? senhas.mensagemSenhaFraca(pendencias) : '';
}

/** POST /auth/trocar_senha (sem login): troca obrigatória da senha vencida ou em branco. */
async function trocarSenhaVencida(req, { usuario: apelido, senha_atual: atual, senha_nova: nova, confirmacao }) {
	const p = await parametros();
	const digitada = String(atual ?? '');
	const candidatos = await porApelido(apelido);
	if (!candidatos.length) return { ok: false, status: 422, mensagem: 'Usuário ou senha inválidos.', campo: 'senha_atual' };
	const usuario = candidatos.find((u) => senhas.confere(digitada, u.senha));
	const alvo = usuario || candidatos[0];
	const bloqueio = await bloqueioTentativas(alvo, p);
	if (bloqueio) return { ok: false, status: 423, mensagem: bloqueio };
	if (!usuario) return { ok: false, status: 422, mensagem: await registrarSenhaErrada(alvo, p), campo: 'senha_atual' };
	if (sim(usuario.bloqueado)) return { ok: false, status: 423, mensagem: 'Este usuário está bloqueado no cadastro de colaboradores. Procure um supervisor.' };
	if (String(usuario.apelido).toUpperCase() === 'XKEYSTI') return { ok: false, status: 403, mensagem: 'A senha do usuário MaestriaTech não é alterada por aqui.' };
	if ((await acessoContador.lerAgora(usuario.codigo)).contador) return { ok: false, status: 403, mensagem: acessoContador.MSG_LOGIN };

	if (confirmacao !== undefined && String(confirmacao) !== String(nova ?? '')) return { ok: false, status: 422, mensagem: 'A confirmação não confere com a senha nova.', campo: 'confirmacao' };
	const fraca = validarNova(nova, p);
	if (fraca) return { ok: false, status: 422, mensagem: fraca, campo: 'senha_nova' };
	if (senhas.confere(String(nova), usuario.senha)) return { ok: false, status: 422, mensagem: 'A senha nova precisa ser diferente da atual.', campo: 'senha_nova' };

	req.userId = usuario.codigo;
	req.origemAuditoria = req.origemAuditoria || 'LOGIN';
	await gravarSenha(req, usuario.codigo, nova, 'troca no login', false, usuario.trocar_senha);
	return { ok: true, mensagem: 'Senha alterada com sucesso.' };
}

/** POST /auth/alt_senha (logado): o próprio colaborador troca a senha. */
async function trocarPropriaSenha(req, { senha_antiga: antiga, senha: nova }) {
	const p = await parametros();
	const u = await porCodigo(req.userId);
	if (!u) return { ok: false, mensagem: 'Usuário não encontrado.', campo: 'senha_atual' };
	if (!senhas.confere(String(antiga ?? ''), u.senha)) return { ok: false, mensagem: 'A senha antiga não confere.', campo: 'senha_atual' };
	const fraca = validarNova(nova, p);
	if (fraca) return { ok: false, mensagem: fraca, campo: 'senha_nova' };
	await gravarSenha(req, u.codigo, nova, 'troca pelo próprio usuário', false, u.trocar_senha);
	return { ok: true, mensagem: 'Senha alterada com sucesso.' };
}

/**
 * Supervisor define a senha de outro colaborador (Mais ações > Alterar senha). trocarNoProximo (padrão na tela:
 * marcado) obriga o colaborador a criar a própria senha no próximo acesso.
 */
async function definirSenha(req, codigo, nova, trocarNoProximo = false) {
	const p = await parametros();
	const u = await porCodigo(codigo);
	if (!u) return { ok: false, status: 404, mensagem: 'Colaborador não encontrado.' };
	if (String(u.apelido).toUpperCase() === 'XKEYSTI') return { ok: false, status: 403, mensagem: 'A senha do usuário MaestriaTech não é alterada pelo MaestriaTech.' };
	if ((await acessoContador.lerAgora(u.codigo)).contador) return { ok: false, status: 422, mensagem: 'O contador entra só pela conta MaestriaTech e não usa senha do MaestriaTech.' };
	const fraca = validarNova(nova, p);
	if (fraca) return { ok: false, status: 422, mensagem: fraca };
	const exigir = !!trocarNoProximo && (await temMarcaTroca());
	await gravarSenha(req, u.codigo, nova, 'senha definida pelo supervisor', exigir, u.trocar_senha);
	return {
		ok: true,
		mensagem: exigir
			? 'Senha alterada. Informe a senha nova ao colaborador: no próximo acesso ele vai criar a própria senha.'
			: 'Senha alterada. Informe a senha nova ao colaborador.',
	};
}

/** Situação do acesso para a prévia e a tela (sem a senha). */
async function situacao(codigo) {
	const p = await parametros();
	const u = await porCodigo(codigo);
	if (!u) return null;
	const emBranco = senhas.confere('', u.senha);
	const marcada = !emBranco && sim(u.trocar_senha);
	const vencida = emBranco || marcada || (p.diasTroca > 0 && Number(u.dias_senha) > p.diasTroca);
	const bloqueadoTentativas = p.bloquearErradas && Number(u.tentativas) >= LIMITE_TENTATIVAS
		&& (u.minutos_bloqueio === null || Number(u.minutos_bloqueio) <= MINUTOS_BLOQUEIO);
	return {
		ultima_troca: u.ult_senha, primeiro_acesso: emBranco, troca_obrigatoria: vencida, troca_proximo_acesso: marcada,
		tentativas: Number(u.tentativas) || 0, bloqueado_tentativas: bloqueadoTentativas,
		formato_antigo: senhas.formatoAntigo(u.senha),
	};
}

/** cad_vend.USUARIO_WINDOWS: um usuário ou lista separada por ";" (u_login.pas ~2969); vazio = qualquer um. */
function usuarioWindowsConfere(cadastro, atual) {
	const c = String(cadastro ?? '').trim().toUpperCase();
	if (!c) return true;
	const a = String(atual ?? '').trim().toUpperCase();
	if (!a) return false;
	return c === a || c.split(';').map((x) => x.trim()).includes(a);
}

/**
 * Login do SAX Separação e do SAX PDV (origem 'sax_separacao' ou 'sax_pdv'; `programa` vai no log): o usuário do Windows da estação precisa ser o do cadastro, como no
 * desktop e na versão do SAX Separação com acesso direto ao banco. Supervisor entra (com log); os demais são
 * bloqueados (DATA_BLOQUEIO_SENHA_ERRADA) e recusados, com a linha na tabela `log` do desktop. Devolve { ok, mensagem }.
 */
async function conferirUsuarioWindows(codigo, usuarioWindows, estacao = '', programa = 'MaestriaTech SEPARACAO') {
	const [u] = await consultar('SELECT APELIDO apelido, SUPERVISOR supervisor, USUARIO_WINDOWS usuario_windows FROM cad_vend WHERE CODIGO = :codigo', { codigo: Number(codigo) || 0 });
	if (!u || usuarioWindowsConfere(u.usuario_windows, usuarioWindows)) return { ok: true };
	const atual = String(usuarioWindows ?? '').trim();
	const log = (historico) => auditoria.logDesktop({ userId: Number(codigo) || 0, headers: {}, computadorAuditoria: `${programa} ${String(estacao || '').trim()}`.slice(0, 30) }, '5', historico);
	if (sim(u.supervisor)) {
		const rotulo = programa === 'MaestriaTech PDV' ? 'MaestriaTech PDV' : 'MaestriaTech Separação';
		await log(`${rotulo}: ACESSO DE USUARIO SUPERVISOR COM ACESSO NÃO PERMITIDO AO LOGIN DO USUARIO: ${u.apelido} USUARIO DO WINDOWS: ${atual}`);
		return { ok: true };
	}
	await executar('UPDATE cad_vend SET DATA_BLOQUEIO_SENHA_ERRADA = NOW() WHERE CODIGO = :codigo', { codigo: Number(codigo) || 0 });
	await log(`${programa === 'MaestriaTech PDV' ? 'MaestriaTech PDV' : 'MaestriaTech Separação'}: NÃO PERMITIDO O LOGIN DO USUARIO: ${u.apelido} USUARIO DO WINDOWS: ${atual}`);
	return { ok: false, mensagem: `Acesso deste usuário do MaestriaTech não é permitido para o usuário do Windows "${atual}". O acesso do usuário foi bloqueado.` };
}

module.exports = {
	LIMITE_TENTATIVAS, parametros, verificarLogin, trocarSenhaVencida, trocarPropriaSenha, definirSenha,
	zerarTentativas, situacao, porCodigo, usuarioWindowsConfere, conferirUsuarioWindows,
};
