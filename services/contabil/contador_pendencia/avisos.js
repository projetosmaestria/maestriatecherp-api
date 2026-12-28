const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Avisos das pendências no sino. Recebe o outro lado: quem já escreveu nela por esse lado ou, na primeira vez, todos os que
 * podem responder pela empresa (sem ninguém, os supervisores) ou os contadores com acesso a ela. Na véspera do prazo, ou no dia,
 * é avisado quem ainda precisa responder. Falha de aviso nunca impede a gravação.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const n = (v) => Number(v) || 0;
const PERMISSAO = '1077.02';
const TIPO = { movimento: 'CONTADOR_PENDENCIA', prazo: 'CONTADOR_PENDENCIA_PRAZO' };
const SEM_COLUNA = /Unknown column '[^']*(TIPO_ACESSO|ACESSO_VALIDO_ATE)'/i;

const real = () => ({ criar: require('../../../utils/notificacao').criar });

const ATIVO = "v.ATIVO = 'S' AND v.ACESSO = 'S' AND v.BLOQUEADO <> 'S'";
const DO_LADO = {
	EMPRESA: " AND v.TIPO_ACESSO <> 'CONTADOR'",
	CONTADOR: " AND v.TIPO_ACESSO = 'CONTADOR' AND (v.ACESSO_VALIDO_ATE IS NULL OR v.ACESSO_VALIDO_ATE <= '1900-01-01' OR v.ACESSO_VALIDO_ATE >= :hoje)",
};

/** Usuários do lado em `origem` (com cad_vend v) que atendem a `onde`. */
async function buscar(lado, origem, onde, repl, hoje) {
	const sql = (filtro) => `SELECT DISTINCT v.CODIGO codigo FROM ${origem} WHERE ${ATIVO}${filtro}${onde}`;
	try { return (await b.consultar(sql(DO_LADO[lado]), { hoje, ...repl })).map((l) => n(l.codigo)); } catch (e) {
		if (!SEM_COLUNA.test(e.message)) throw e;
		return lado === 'CONTADOR' ? [] : (await b.consultar(sql(''), repl)).map((l) => n(l.codigo)); // base sem o acesso do contador
	}
}
const cadastro = () => `${PUB()}.cad_vend v`;
/** Tem todas as permissões e a empresa liberada. */
const permitido = (permissoes) => `${permissoes.map((_, i) => ` AND EXISTS (SELECT 1 FROM ${PRI()}.permissoes x WHERE x.VENDEDOR = v.CODIGO AND x.OPCOES = :permissao${i})`).join('')}
		AND EXISTS (SELECT 1 FROM ${PRI()}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :filial)`;
const valores = (permissoes, filial) => ({ filial: n(filial), ...Object.fromEntries(permissoes.map((p, i) => [`permissao${i}`, p])) });

/** Todos do lado com as permissões e a empresa liberada; na empresa, sem ninguém, os supervisores. */
async function usuariosDoLado(lado, filial, permissoes, hoje = regras.hojeSP()) {
	const todos = await buscar(lado, cadastro(), permitido(permissoes), valores(permissoes, filial), hoje);
	return todos.length || lado === 'CONTADOR' ? todos : buscar(lado, cadastro(), " AND v.SUPERVISOR = 'S'", {}, hoje);
}

/** Usuários do lado que recebem o aviso da pendência. */
async function destinatarios(p, lado, hoje = regras.hojeSP()) {
	const daConversa = await buscar(lado, `${PRI()}.contador_pendencia_mensagem m JOIN ${cadastro()} ON v.CODIGO = m.ID_USUARIO`,
		` AND m.PENDENCIA_ID = :id AND m.LADO = :lado AND (v.SUPERVISOR = 'S' OR (1 = 1${permitido([PERMISSAO])}))`, { id: n(p.codigo), lado, ...valores([PERMISSAO], p.filial) }, hoje);
	return daConversa.length ? daConversa : usuariosDoLado(lado, p.filial, [PERMISSAO], hoje);
}

const aviso = (p, tipo, titulo, mensagem, registroId) => ({ tipo, titulo: titulo.slice(0, 150), mensagem: mensagem.slice(0, 500), link: `accounting/accountant_requests/view/${n(p.codigo)}`, registroTabela: 'contador_pendencia', registroId: String(registroId) });

const TITULOS = {
	abrir: 'Nova pendência', responder: 'Resposta na pendência', reabrir: 'Pendência reaberta', concluir: 'Pendência concluída', cancelar: 'Pendência cancelada',
};

/** Avisa o outro lado do que `lado` fez. Devolve quantos foram avisados (nulo = o aviso falhou). */
async function movimento(p, acao, { lado, usuario, texto = '' }, deps = real()) {
	try {
		const para = (await destinatarios(p, regras.outro(lado))).filter((x) => x !== n(usuario));
		const mensagem = [p.empresa, texto, p.prazo && regras.ativa(p.situacao) ? `Prazo: ${regras.br(p.prazo)}.` : ''].filter(Boolean).join(' · ');
		for (const u of para) await deps.criar(u, aviso(p, TIPO.movimento, `${TITULOS[acao]}: ${p.titulo}`, mensagem, p.codigo));
		return para.length;
	} catch (e) {
		console.error('[Pendências do contador] aviso no sino:', e.message);
		return null;
	}
}

/** Todo dia: pendências abertas que vencem hoje ou amanhã. Um aviso por usuário, pendência e prazo. */
async function prazos({ hoje = regras.hojeSP(), deps = real() } = {}) {
	const lista = await b.consultar(`SELECT ${consulta.SELECT()} ${consulta.FROM()} WHERE p.SITUACAO = 'ABERTA' AND p.PRAZO BETWEEN :hoje AND DATE_ADD(:hoje, INTERVAL 1 DAY) ORDER BY p.PRAZO, p.ID`, { hoje });
	if (!lista.length) return { avisos: 0 };
	await require('../../../utils/notificacao').garantirEstrutura();
	let avisos = 0;
	for (const p of lista) {
		try {
			const registro = `${n(p.codigo)}:${p.prazo}`;
			const feitos = new Set((await b.consultar(`SELECT USUARIO_ID usuario FROM ${bancoEmpresa.banco('xlog')}.avisoslog WHERE TIPO = :tipo AND REGISTRO_TABELA = 'contador_pendencia' AND REGISTRO_ID = :registro`, { tipo: TIPO.prazo, registro })).map((l) => n(l.usuario)));
			for (const u of (await destinatarios(p, regras.vez(p), hoje)).filter((x) => !feitos.has(x))) {
				await deps.criar(u, aviso(p, TIPO.prazo, `Pendência vence ${p.prazo === hoje ? 'hoje' : 'amanhã'}: ${p.titulo}`, [p.empresa, 'Ela ainda não foi respondida.'].filter(Boolean).join(' · '), registro));
				avisos++;
			}
		} catch (e) { console.error(`[Pendências do contador] aviso da pendência ${n(p.codigo)}:`, e.message); }
	}
	return { avisos };
}

module.exports = { movimento, prazos, destinatarios, usuariosDoLado, TIPO, PERMISSAO };
