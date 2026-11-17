const crypto = require('crypto');
const c = require('./comum');

/*
 * Um operador por pedido sem GET_LOCK de conexão (plano 3.2, decisão 2): uma linha por pedido em
 * principal.separacao_trava (chave primária = ORCAMENTO), com a chave secreta da sessão e a validade renovada pelo
 * sinal do SAX Separação (a cada 30 s, validade de 120 s). A trava vencida pode ser tomada por outra estação; enquanto
 * ninguém a toma, o sinal e a gravação da estação dona a retomam (rede instável no galpão não derruba a conferência).
 *
 * O aplicativo de celular enxerga esta trava (movimento_pro_orca.separacaoDeOutro) e a conferência enxerga a
 * separação em andamento no celular e o GET_LOCK das estações com a versão antiga (abertura.js).
 *
 * DADOS (JSON) guarda o que o servidor precisa na gravação e não pode vir do aplicativo: a foto das quantidades na
 * abertura (concorrência, plano 3.3), o carrinho e os movimentos do celular, o setor, se a separação era nova e se a
 * conferência é às cegas.
 */

const COLUNAS = `ORCAMENTO, SESSAO_ID, CHAVE, EMPRESA_ID, USUARIO_ID, APELIDO, ESTACAO, INICIO, ULTIMO_SINAL, VALIDADE, DADOS,
	(VALIDADE > NOW()) AS VALIDA`;

function ler(r) {
	if (!r) return null;
	let dados = {};
	try { dados = r.DADOS ? JSON.parse(r.DADOS) : {}; } catch (e) { dados = {}; }
	return {
		pedido: Number(r.ORCAMENTO), sessao_id: Number(r.SESSAO_ID), chave: String(r.CHAVE || ''), empresa: Number(r.EMPRESA_ID) || 0,
		usuario_id: Number(r.USUARIO_ID) || 0, apelido: c.texto(r.APELIDO), estacao: c.texto(r.ESTACAO),
		inicio: c.dataSql(r.INICIO), ultimo_sinal: c.dataSql(r.ULTIMO_SINAL), validade: c.dataSql(r.VALIDADE),
		valida: Number(r.VALIDA) === 1 || r.VALIDA === true, dados,
	};
}

/** Trava do pedido (vencida ou não), com FOR UPDATE quando há transação. null sem trava ou sem a tabela. */
async function doPedido(pedido, t = null) {
	try {
		return ler(await c.primeira(`SELECT ${COLUNAS} FROM ${c.PRI()}.separacao_trava WHERE ORCAMENTO = :p${t ? ' FOR UPDATE' : ''}`, { p: pedido }, t));
	} catch (e) {
		if (c.tabelaNaoExiste(e)) {
			if (t) throw new c.ErroConferencia(503, 'sem_script', 'Esta base ainda não tem a tabela da trava da conferência. Peça ao suporte para aplicar o script do banco (script_conferencia_api.sql).');
			return null;
		}
		throw e;
	}
}

/** Trava da sessão (FOR UPDATE quando há transação). */
async function daSessao(sessaoId, t = null) {
	try {
		return ler(await c.primeira(`SELECT ${COLUNAS} FROM ${c.PRI()}.separacao_trava WHERE SESSAO_ID = :s${t ? ' FOR UPDATE' : ''}`, { s: sessaoId }, t));
	} catch (e) {
		if (c.tabelaNaoExiste(e)) return null;
		throw e;
	}
}

/** Pedidos com trava válida: Map pedido → { usuario_id, nome, estacao, desde }. */
async function emConferencia(pedidos) {
	const lista = [...new Set((pedidos || []).map(Number).filter((x) => x > 0))];
	const mapa = new Map();
	if (!lista.length) return mapa;
	try {
		const l = await c.consultar(`SELECT ORCAMENTO, USUARIO_ID, APELIDO, ESTACAO, INICIO FROM ${c.PRI()}.separacao_trava
			WHERE ORCAMENTO IN (:lista) AND VALIDADE > NOW()`, { lista });
		for (const r of l) mapa.set(Number(r.ORCAMENTO), { usuario_id: Number(r.USUARIO_ID), nome: c.texto(r.APELIDO), estacao: c.texto(r.ESTACAO), desde: c.dataSql(r.INICIO) });
	} catch (e) {
		if (!c.tabelaNaoExiste(e)) throw e;
	}
	return mapa;
}

const quem = (tr) => ({ por: tr.apelido || `Usuário ${tr.usuario_id}`, usuario_id: tr.usuario_id, estacao: tr.estacao, desde: tr.inicio });

/**
 * Pega a trava do pedido na transação da abertura (a linha do pedido em cad_orca já está com FOR UPDATE, então duas
 * aberturas ao mesmo tempo esperam uma pela outra). Recusa (409 em_uso) se outra sessão tem a trava válida; a mesma
 * estação e o mesmo usuário retomam (o programa foi fechado e aberto de novo). Devolve { chave, anterior } — anterior
 * é a trava tomada (vencida ou da mesma estação), para a abertura fechar a sessão antiga.
 */
async function pegar(t, { pedido, sessaoId, usuarioId, apelido, estacao, empresa, dados }) {
	const atual = await doPedido(pedido, t);
	let anterior = null;
	if (atual) {
		const mesmaEstacao = atual.usuario_id === Number(usuarioId) && !!estacao && atual.estacao.toUpperCase() === String(estacao).toUpperCase();
		if (atual.valida && !mesmaEstacao) {
			const q = quem(atual);
			throw new c.ErroConferencia(409, 'em_uso', `O pedido ${pedido} já está em conferência por ${q.por}${q.estacao ? ` na estação ${q.estacao}` : ''}${q.desde ? ` desde ${c.texto(q.desde).slice(11, 16)}` : ''}.`, q);
		}
		anterior = atual;
		await c.executar(`DELETE FROM ${c.PRI()}.separacao_trava WHERE ORCAMENTO = :p`, { p: pedido }, t);
	}
	const chave = crypto.randomUUID();
	await c.executar(`INSERT INTO ${c.PRI()}.separacao_trava (ORCAMENTO, SESSAO_ID, CHAVE, EMPRESA_ID, USUARIO_ID, APELIDO, ESTACAO, INICIO, ULTIMO_SINAL, VALIDADE, DADOS)
		VALUES (:pedido, :sessao, :chave, :empresa, :usuario, :apelido, :estacao, NOW(), NOW(), DATE_ADD(NOW(), INTERVAL :validade SECOND), :dados)`, {
		pedido, sessao: sessaoId, chave, empresa: empresa || 0, usuario: Number(usuarioId) || 0, apelido: c.cortar(apelido, 20), estacao: c.cortar(estacao, 60),
		validade: c.VALIDADE_S, dados: JSON.stringify(dados || {}),
	}, t);
	return { chave, anterior };
}

/**
 * Confere a trava da sessão para o sinal, a gravação e o cancelamento: a chave confere e a sessão ainda é a dona
 * (mesmo vencida, se ninguém tomou o pedido — retomada). Senão 409 trava_perdida.
 */
async function conferir(t, sessaoId, chave, usuarioId) {
	const tr = await daSessao(sessaoId, t);
	if (!tr || !chave || tr.chave !== String(chave)) {
		throw new c.ErroConferencia(409, 'trava_perdida', 'A conferência deste pedido não está mais com esta estação (a conexão ficou fora do ar por mais de 2 minutos e o pedido foi aberto em outra estação, ou a conferência foi encerrada). Nada foi gravado; abra o pedido de novo.');
	}
	if (usuarioId !== undefined && tr.usuario_id !== Number(usuarioId)) {
		throw new c.ErroConferencia(409, 'trava_perdida', `Esta conferência foi aberta por ${tr.apelido || `outro usuário`}. Entre com o mesmo usuário para continuar.`, quem(tr));
	}
	return tr;
}

/** Renova a validade (sinal). */
async function renovar(t, sessaoId) {
	await c.executar(`UPDATE ${c.PRI()}.separacao_trava SET ULTIMO_SINAL = NOW(), VALIDADE = DATE_ADD(NOW(), INTERVAL :v SECOND) WHERE SESSAO_ID = :s`, { s: sessaoId, v: c.VALIDADE_S }, t);
}

async function gravarDados(t, sessaoId, dados) {
	await c.executar(`UPDATE ${c.PRI()}.separacao_trava SET DADOS = :d WHERE SESSAO_ID = :s`, { s: sessaoId, d: JSON.stringify(dados || {}) }, t);
}

async function soltar(t, sessaoId) {
	await c.executar(`DELETE FROM ${c.PRI()}.separacao_trava WHERE SESSAO_ID = :s`, { s: sessaoId }, t);
}

module.exports = { doPedido, daSessao, emConferencia, pegar, conferir, renovar, gravarDados, soltar, quem };
