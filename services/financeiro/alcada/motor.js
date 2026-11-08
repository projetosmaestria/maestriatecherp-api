const crypto = require('crypto');
const b = require('../baixa/banco');
const notificacao = require('../../../utils/notificacao');

/*
 * Motor de alçadas do contas a pagar (scripts_banco/script_alcadas_pagar.sql).
 *
 * - O título entra no motor pelo gatilho de ct_pagar (inclusão em empresa com alçada ativa, a partir da data de
 *   corte) ou pela sincronização (ativação com data de corte no passado). Entra com REABRIR = 'S'.
 * - montarCadeia(): calcula o nível exigido (faixa de valor + regras por empresa, plano financeiro com as contas
 *   filhas, centro de custo e projeto, com escalonamento), monta uma etapa por nível até o exigido (nível sem
 *   aprovador vigente é dispensado, exceto o exigido) e guarda o retrato do título.
 * - decidir(): aprovar (cascata; aprovador com alçada plena decide sozinho até o próprio nível) ou reprovar (motivo
 *   obrigatório). Concluída a cadeia, o título fica autorizado a pagar (AP) e LIBERADO_PAGAMENTO = 'S'.
 * - Toda ação vai para aprovacao_trilha (só inclusão, hash encadeado por título).
 *
 * As gravações em ct_pagar feitas aqui marcam @alcada_motor = 1 na conexão (o gatilho deixa o motor liberar).
 * A regra de quem decide é a do cadastro de aprovadores: supervisor não tem atalho (segregação de funções).
 */

const FIN = b.FIN;
const PRI = b.PRI;
const PUB = b.PUB;

class ErroAlcada extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const agoraTexto = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };
const somarHoras = (texto, horas) => {
	const d = new Date(texto.replace(' ', 'T'));
	d.setTime(d.getTime() + (Number(horas) || 0) * 3600 * 1000);
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/** Executa a rotina com @alcada_motor = 1 na conexão da transação (o gatilho de ct_pagar aceita a liberação). */
async function comMotor(t, rotina) {
	await b.executar('SET @alcada_motor = 1', {}, t);
	try {
		return await rotina();
	} finally {
		await b.executar('SET @alcada_motor = NULL', {}, t).catch(() => {});
	}
}

// ---------- parâmetros e cadastros ----------

async function parametros(filial, t = null) {
	const [p] = await b.consultar(`SELECT alcada_ativa, DATE_FORMAT(alcada_data_corte, '%Y-%m-%d') AS alcada_data_corte,
			alcada_documento_ausente, alcada_prazo_pendente_horas
		FROM ${PRI()}.empresa_parametros WHERE empresa_id = :f LIMIT 1`, { f: filial }, t).catch(() => []);
	return {
		ativa: !!p && p.alcada_ativa === 'S',
		data_corte: (p && p.alcada_data_corte) || null,
		documento_ausente: (p && p.alcada_documento_ausente) || 'J',
		prazo_pendente_horas: Number(p && p.alcada_prazo_pendente_horas) || 24,
	};
}

async function niveisAtivos(t = null) {
	return b.consultar(`SELECT ID AS id, CODIGO AS codigo, NOME AS nome, ORDEM AS ordem, VALOR_MIN AS valor_min, VALOR_MAX AS valor_max,
			HORAS_SLA AS horas_sla FROM ${FIN()}.alcada_nivel WHERE ATIVO = 'S' ORDER BY ORDEM, ID`, {}, t);
}

/** Plano financeiro e os superiores dele (a regra de um plano vale para as contas filhas). */
async function planoEAncestrais(planoId, t = null) {
	const lista = [];
	let atual = Number(planoId) || 0;
	while (atual > 0 && !lista.includes(atual) && lista.length < 30) {
		lista.push(atual);
		const [p] = await b.consultar(`SELECT SUPERIOR AS superior FROM ${PRI()}.plano_financeiro WHERE CODIGO = :c`, { c: atual }, t);
		atual = p ? Number(p.superior) || 0 : 0;
	}
	return lista;
}

/** Índice (na lista ordenada de níveis) do nível exigido só pelo valor da parcela. */
function indicePorValor(niveis, valor) {
	let achado = -1;
	niveis.forEach((n, i) => {
		const min = Number(n.valor_min) || 0;
		const max = Number(n.valor_max) || 0;
		if (valor >= min && (max === 0 || valor <= max)) achado = i;
	});
	if (achado >= 0) return achado;
	// Faixas com buraco: o maior nível cujo mínimo o valor alcança
	niveis.forEach((n, i) => { if (valor >= (Number(n.valor_min) || 0)) achado = i; });
	return Math.max(achado, 0);
}

/**
 * Nível exigido do título: faixa de valor, nível mínimo das regras que se aplicam e o maior escalonamento.
 * Devolve { niveis, indice, nivel, porValor, regras }.
 */
async function nivelExigido(titulo, t = null) {
	const niveis = await niveisAtivos(t);
	if (!niveis.length) return { niveis, indice: -1, nivel: null, porValor: null, regras: [] };
	const valor = Number(titulo.valor) || 0;
	const base = indicePorValor(niveis, valor);
	const planos = await planoEAncestrais(titulo.plano, t);
	const regras = await b.consultar(`SELECT ID AS id, DESCRICAO AS descricao, NIVEL_MINIMO_ID AS nivel_minimo_id, ESCALONA AS escalona
		FROM ${FIN()}.alcada_regra
		WHERE ATIVO = 'S' AND FILIAL IN (0, :f) AND CENTRO_CUSTO_ID IN (0, :cc) AND PROJETO_ID IN (0, :pj)
		  AND (PLANO_ID = 0 OR PLANO_ID IN (:planos))`,
	{ f: titulo.filial, cc: titulo.centro_custo, pj: titulo.projeto, planos: planos.length ? planos : [0] }, t);
	let indice = base;
	let escalona = 0;
	for (const r of regras) {
		const i = niveis.findIndex((n) => n.id === Number(r.nivel_minimo_id));
		if (i > indice) indice = i;
		escalona = Math.max(escalona, Number(r.escalona) || 0);
	}
	indice = Math.min(indice + escalona, niveis.length - 1);
	return { niveis, indice, nivel: niveis[indice], porValor: niveis[base], regras };
}

const SQL_USUARIO_ATIVO = `v.ATIVO = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'`;

/**
 * Aprovadores vigentes de um nível para o título (empresa, centro de custo e projeto), com os substitutos dos
 * titulares afastados. Cada item: { usuario, nome, plena, titular (quando é substituto), vinculo }.
 */
async function aprovadoresDoNivel(titulo, nivelId, data, t = null) {
	const titulares = await b.consultar(`SELECT a.ID AS vinculo, a.USUARIO_ID AS usuario, TRIM(v.NOME) AS nome, a.PLENA AS plena
		FROM ${FIN()}.alcada_aprovador a JOIN ${PUB()}.cad_vend v ON v.CODIGO = a.USUARIO_ID
		WHERE a.ATIVO = 'S' AND a.NIVEL_ID = :n AND a.FILIAL IN (0, :f) AND a.CENTRO_CUSTO_ID IN (0, :cc) AND a.PROJETO_ID IN (0, :pj)
		  AND a.VIGENCIA_INI <= :d AND (a.VIGENCIA_FIM IS NULL OR a.VIGENCIA_FIM >= :d) AND ${SQL_USUARIO_ATIVO}`,
	{ n: nivelId, f: titulo.filial, cc: titulo.centro_custo, pj: titulo.projeto, d: data }, t);
	const lista = titulares.map((x) => ({ ...x, titular: 0 }));
	if (titulares.length) {
		const subs = await b.consultar(`SELECT s.TITULAR_ID AS titular, s.SUBSTITUTO_ID AS usuario, TRIM(v.NOME) AS nome
			FROM ${FIN()}.alcada_substituto s JOIN ${PUB()}.cad_vend v ON v.CODIGO = s.SUBSTITUTO_ID
			WHERE s.CANCELADO = 'N' AND s.TITULAR_ID IN (:titulares) AND s.INICIO <= :d AND s.FIM >= :d AND ${SQL_USUARIO_ATIVO}`,
		{ titulares: titulares.map((x) => x.usuario), d: data }, t);
		for (const s of subs) {
			const tit = titulares.find((x) => x.usuario === s.titular);
			lista.push({ vinculo: tit.vinculo, usuario: s.usuario, nome: s.nome, plena: tit.plena, titular: s.titular });
		}
	}
	return lista;
}

// ---------- título ----------

async function lerTitulo(pagarId, t = null) {
	const [x] = await b.consultar(`SELECT p.CODIGO AS codigo, p.FILIAL AS filial, TRIM(p.DOCUMENTO) AS documento, p.FORNECEDOR AS fornecedor,
			TRIM(f.RAZAO_SOCIAL) AS fornecedor_nome, p.VALOR AS valor, IFNULL(p.VALOR_PAGO, 0) AS valor_pago, p.CENTRO_CUSTO AS plano,
			p.DEPART AS centro_custo, IFNULL(p.ID_PROJETO, 0) AS projeto, p.PARCELA AS parcela, IFNULL(p.AGRUP_DESTINO, 0) AS agrup_destino,
			DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, p.LIBERADO_PAGAMENTO AS liberado,
			CONCAT_WS('|', TRIM(f.BANCO), TRIM(f.AGENCIA), TRIM(f.CONTA), TRIM(f.NOME_TITULAR_CONTA), TRIM(f.CHAVE_PIX)) AS dados_bancarios
		FROM ${FIN()}.ct_pagar p LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR
		WHERE p.CODIGO = :c`, { c: pagarId }, t);
	if (!x) return null;
	return { ...x, valor: b.r2(x.valor), dados_bancarios_hash: crypto.createHash('sha256').update(String(x.dados_bancarios || '')).digest('hex') };
}

const semTabela = (e) => /ER_NO_SUCH_TABLE|doesn't exist/i.test(`${(e && e.original && e.original.code) || ''} ${(e && e.message) || ''}`);

async function lerAprovacao(pagarId, t = null, travar = false) {
	const [a] = await b.consultar(`SELECT PAGAR_ID AS pagar_id, FILIAL AS filial, SITUACAO AS situacao, REABRIR AS reabrir, CICLO AS ciclo,
			NIVEL_EXIGIDO_ID AS nivel_exigido_id, ETAPA_ATUAL AS etapa_atual, DATE_FORMAT(PRAZO_SLA, '%Y-%m-%d %H:%i:%s') AS prazo_sla,
			SEM_APROVADOR AS sem_aprovador, VALOR AS valor, FORNECEDOR AS fornecedor, DADOS_BANCARIOS_HASH AS dados_bancarios_hash,
			DATE_FORMAT(AUTORIZADO_EM, '%Y-%m-%d %H:%i:%s') AS autorizado_em
		FROM ${FIN()}.aprovacao_titulo WHERE PAGAR_ID = :c${travar ? ' FOR UPDATE' : ''}`, { c: pagarId }, t)
		// Base sem o script_alcadas_pagar.sql (a mesma API atende todos os clientes): título fora da alçada
		.catch((e) => (semTabela(e) ? [] : Promise.reject(e)));
	return a || null;
}

// ---------- trilha ----------

/**
 * Grava uma linha da trilha (só inclusão) encadeada ao hash da linha anterior do mesmo título.
 * Chame com o título travado (FOR UPDATE em aprovacao_titulo) para a sequência não se cruzar.
 */
async function registrarTrilha(t, d) {
	const [ultima] = await b.consultar(`SELECT HASH AS hash FROM ${FIN()}.aprovacao_trilha WHERE PAGAR_ID = :p ORDER BY ID DESC LIMIT 1`, { p: d.pagarId }, t);
	const linha = {
		PAGAR_ID: d.pagarId, CICLO: d.ciclo || 0, ACAO: d.acao, NIVEL_ID: d.nivelId || 0, USUARIO_ID: d.usuarioId || 0,
		TITULAR_ID: d.titularId || 0, ORIGEM: String(d.origem || 'SISTEMA').slice(0, 10), DISPOSITIVO: String(d.dispositivo || '').slice(0, 120),
		IP: String(d.ip || '').slice(0, 45), DATA_HORA: d.dataHora || agoraTexto(), VALOR: b.r2(d.valor), FORNECEDOR: d.fornecedor || 0,
		FORNECEDOR_NOME: String(d.fornecedorNome || '').slice(0, 120), MOTIVO: String(d.motivo || '').slice(0, 1000),
		DETALHE: d.detalhe ? JSON.stringify(d.detalhe) : null, ASSINATURA: String(d.assinatura || '').slice(0, 255),
		HASH_ANTERIOR: (ultima && ultima.hash) || '',
	};
	linha.HASH = hashDaLinha(linha);
	const cols = Object.keys(linha);
	await b.inserir(`INSERT INTO ${FIN()}.aprovacao_trilha (${cols.join(', ')}) VALUES (${cols.map((c) => `:${c}`).join(', ')})`, linha, t);
	return linha.HASH;
}

function hashDaLinha(l) {
	const campos = [l.HASH_ANTERIOR, l.PAGAR_ID, l.CICLO, l.ACAO, l.NIVEL_ID, l.USUARIO_ID, l.TITULAR_ID, l.ORIGEM, l.DISPOSITIVO, l.IP,
		String(l.DATA_HORA).slice(0, 19), b.r2(l.VALOR).toFixed(2), l.FORNECEDOR, l.FORNECEDOR_NOME, l.MOTIVO, l.DETALHE || '', l.ASSINATURA];
	return crypto.createHash('sha256').update(JSON.stringify(campos.map((x) => String(x ?? '')))).digest('hex');
}

/** Trilha do título com a conferência da cadeia de hashes (integra: false aponta a primeira linha divergente). */
async function trilha(pagarId, t = null) {
	const linhas = await b.consultar(`SELECT r.ID AS id, r.PAGAR_ID, r.CICLO, r.ACAO, r.NIVEL_ID, r.USUARIO_ID, r.TITULAR_ID, r.ORIGEM, r.DISPOSITIVO, r.IP,
			DATE_FORMAT(r.DATA_HORA, '%Y-%m-%d %H:%i:%s') AS DATA_HORA, r.VALOR, r.FORNECEDOR, r.FORNECEDOR_NOME, r.MOTIVO, r.DETALHE, r.ASSINATURA,
			r.HASH_ANTERIOR, r.HASH, n.CODIGO AS nivel_codigo, TRIM(u.NOME) AS usuario_nome, TRIM(ti.NOME) AS titular_nome
		FROM ${FIN()}.aprovacao_trilha r
		LEFT JOIN ${FIN()}.alcada_nivel n ON n.ID = r.NIVEL_ID
		LEFT JOIN ${PUB()}.cad_vend u ON u.CODIGO = r.USUARIO_ID
		LEFT JOIN ${PUB()}.cad_vend ti ON ti.CODIGO = r.TITULAR_ID
		WHERE r.PAGAR_ID = :p ORDER BY r.ID`, { p: pagarId }, t);
	let anterior = '';
	let divergente = null;
	for (const l of linhas) {
		if (!divergente && (l.HASH_ANTERIOR !== anterior || hashDaLinha(l) !== l.HASH)) divergente = l.id;
		anterior = l.HASH;
	}
	return {
		integra: !divergente,
		linha_divergente: divergente,
		linhas: linhas.map((l) => ({
			id: l.id, ciclo: l.CICLO, acao: l.ACAO, nivel: l.nivel_codigo || '', usuario: l.USUARIO_ID, usuario_nome: l.usuario_nome || (l.USUARIO_ID ? '' : 'Sistema'),
			titular: l.TITULAR_ID, titular_nome: l.titular_nome || '', origem: l.ORIGEM, dispositivo: l.DISPOSITIVO, ip: l.IP, data_hora: l.DATA_HORA,
			valor: Number(l.VALOR), fornecedor: l.FORNECEDOR, fornecedor_nome: l.FORNECEDOR_NOME, motivo: l.MOTIVO,
			detalhe: l.DETALHE ? JSON.parse(l.DETALHE) : null, assinado: !!l.ASSINATURA, hash: l.HASH,
		})),
	};
}

// ---------- cadeia ----------

/**
 * (Re)monta a cadeia do título. Chame dentro de transação. Título pago, excluído ou agrupado sai da fila.
 * Devolve a aprovação atualizada.
 */
async function montarCadeia(pagarId, t, contexto = {}) {
	const ap = await lerAprovacao(pagarId, t, true);
	if (!ap) return null;
	const tit = await lerTitulo(pagarId, t);
	const agora = agoraTexto();
	if (!tit) {
		await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = 'X', REABRIR = 'N', ETAPA_ATUAL = 0, PRAZO_SLA = NULL, ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`, { a: agora, p: pagarId }, t);
		await registrarTrilha(t, { pagarId, ciclo: ap.ciclo, acao: 'FORA', motivo: 'Título excluído.' });
		return lerAprovacao(pagarId, t);
	}
	if (tit.agrup_destino > 0 || tit.valor_pago > 0) {
		await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = IF(:pago, SITUACAO, 'X'), REABRIR = 'N', ETAPA_ATUAL = 0, PRAZO_SLA = NULL, ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`,
			{ pago: tit.valor_pago > 0 ? 1 : 0, a: agora, p: pagarId }, t);
		return lerAprovacao(pagarId, t);
	}

	const ciclo = (Number(ap.ciclo) || 0) + 1;
	await b.executar(`UPDATE ${FIN()}.aprovacao_etapa SET SITUACAO = 'C' WHERE PAGAR_ID = :p AND SITUACAO = 'A'`, { p: pagarId }, t);
	const exigido = await nivelExigido(tit, t);
	const hoje = agora.slice(0, 10);
	const etapas = [];
	let semAprovador = 'N';
	if (exigido.nivel) {
		for (let i = 0; i <= exigido.indice; i += 1) {
			const n = exigido.niveis[i];
			const aprovadores = await aprovadoresDoNivel(tit, n.id, hoje, t);
			const ultimo = i === exigido.indice;
			// Nível sem aprovador vigente: dispensado (registrado na trilha), menos o exigido, que espera o cadastro
			const situacao = aprovadores.length || ultimo ? 'A' : 'D';
			if (!aprovadores.length && ultimo) semAprovador = 'S';
			etapas.push({ nivel: n, situacao, aprovadores });
		}
	} else {
		semAprovador = 'S';
	}

	const ids = [];
	for (const e of etapas) {
		ids.push(await b.inserir(`INSERT INTO ${FIN()}.aprovacao_etapa (PAGAR_ID, CICLO, ORDEM, NIVEL_ID, SITUACAO) VALUES (:p, :c, :o, :n, :s)`,
			{ p: pagarId, c: ciclo, o: e.nivel.ordem, n: e.nivel.id, s: e.situacao }, t));
	}
	const iAtual = etapas.findIndex((e) => e.situacao === 'A');
	const etapaAtual = iAtual >= 0 ? ids[iAtual] : 0;
	const prazo = iAtual >= 0 ? somarHoras(agora, etapas[iAtual].nivel.horas_sla) : null;
	if (etapaAtual) await b.executar(`UPDATE ${FIN()}.aprovacao_etapa SET INICIO = :a WHERE ID = :id`, { a: agora, id: etapaAtual }, t);

	await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = 'A', REABRIR = 'N', CICLO = :c, FILIAL = :f, NIVEL_EXIGIDO_ID = :n, ETAPA_ATUAL = :e,
			PRAZO_SLA = :prazo, SEM_APROVADOR = :sem, VALOR = :v, FORNECEDOR = :forn, PLANO_ID = :pl, CENTRO_CUSTO_ID = :cc, PROJETO_ID = :pj,
			DADOS_BANCARIOS_HASH = :h, AUTORIZADO_EM = NULL, ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`, {
		c: ciclo, f: tit.filial, n: exigido.nivel ? exigido.nivel.id : 0, e: etapaAtual, prazo, sem: semAprovador, v: tit.valor, forn: tit.fornecedor,
		pl: tit.plano, cc: tit.centro_custo, pj: tit.projeto, h: tit.dados_bancarios_hash, a: agora, p: pagarId,
	}, t);
	// Título que estava autorizado e foi alterado: a liberação volta para N (o gatilho já faz isso nas alterações fora do motor)
	if (tit.liberado === 'S') {
		await comMotor(t, () => b.executar(`UPDATE ${FIN()}.ct_pagar SET LIBERADO_PAGAMENTO = 'N', DATA_APROVACAO = NULL WHERE CODIGO = :p`, { p: pagarId }, t));
	}

	await registrarTrilha(t, {
		pagarId, ciclo, acao: ciclo === 1 ? 'ENTRADA' : 'REABERTO', nivelId: exigido.nivel ? exigido.nivel.id : 0, valor: tit.valor,
		fornecedor: tit.fornecedor, fornecedorNome: tit.fornecedor_nome, usuarioId: contexto.usuarioId, origem: contexto.origem,
		motivo: contexto.motivo || (ciclo === 1 ? '' : 'Cadeia refeita: título alterado ou cadastro da alçada (níveis, regras, aprovadores, substitutos) mudou.'),
		detalhe: {
			nivel_exigido: exigido.nivel ? exigido.nivel.codigo : null,
			nivel_pelo_valor: exigido.porValor ? exigido.porValor.codigo : null,
			regras: exigido.regras.map((r) => ({ id: r.id, descricao: r.descricao })),
			cadeia: etapas.map((e) => ({ nivel: e.nivel.codigo, situacao: e.situacao, aprovadores: e.aprovadores.map((a) => a.nome) })),
			sem_aprovador: semAprovador === 'S',
		},
	});
	for (const e of etapas.filter((x) => x.situacao === 'D')) {
		await registrarTrilha(t, { pagarId, ciclo, acao: 'DISPENSADO', nivelId: e.nivel.id, valor: tit.valor, fornecedor: tit.fornecedor, fornecedorNome: tit.fornecedor_nome, motivo: 'Nível sem aprovador vigente para o título.' });
	}
	if (iAtual >= 0) await avisarAprovadores(tit, etapas[iAtual].aprovadores, etapas[iAtual].nivel);
	return lerAprovacao(pagarId, t);
}

async function avisarAprovadores(tit, aprovadores, nivel) {
	for (const a of aprovadores) {
		await notificacao.criar(a.usuario, {
			tipo: 'ALCADA', titulo: `Título a pagar ${tit.codigo} aguardando aprovação (${nivel.codigo})`,
			mensagem: `${tit.fornecedor_nome || 'Fornecedor'} — R$ ${b.moeda(tit.valor)}, vencimento ${b.dataBr(tit.vencimento)}.`,
			link: `financial/payments?codigo=${tit.codigo}`, registroTabela: 'ct_pagar', registroId: tit.codigo,
		}).catch(() => {});
	}
}

/** Etapas do ciclo atual com os aprovadores de cada uma (para a tela e o aplicativo). */
async function cadeia(pagarId, t = null) {
	const ap = await lerAprovacao(pagarId, t);
	if (!ap) return null;
	const tit = await lerTitulo(pagarId, t);
	const etapas = await b.consultar(`SELECT e.ID AS id, e.ORDEM AS ordem, e.NIVEL_ID AS nivel_id, n.CODIGO AS nivel, n.NOME AS nivel_nome, e.SITUACAO AS situacao,
			e.DECIDIDO_POR AS decidido_por, TRIM(v.NOME) AS decidido_por_nome, DATE_FORMAT(e.DECIDIDO_EM, '%Y-%m-%d %H:%i:%s') AS decidido_em,
			DATE_FORMAT(e.INICIO, '%Y-%m-%d %H:%i:%s') AS inicio
		FROM ${FIN()}.aprovacao_etapa e LEFT JOIN ${FIN()}.alcada_nivel n ON n.ID = e.NIVEL_ID LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = e.DECIDIDO_POR
		WHERE e.PAGAR_ID = :p AND e.CICLO = :c ORDER BY e.ORDEM, e.ID`, { p: pagarId, c: ap.ciclo }, t);
	const hoje = agoraTexto().slice(0, 10);
	for (const e of etapas) {
		e.aprovadores = e.situacao === 'A' && tit ? (await aprovadoresDoNivel(tit, e.nivel_id, hoje, t)).map((a) => ({ usuario: a.usuario, nome: a.nome, plena: a.plena === 'S', titular: a.titular })) : [];
		e.atual = e.id === Number(ap.etapa_atual);
	}
	return { ...ap, etapas };
}

// ---------- decisão ----------

/** Vínculos do usuário que valem para o título hoje (direto ou como substituto), por nível. */
async function vinculosDoUsuario(tit, usuarioId, t = null) {
	const hoje = agoraTexto().slice(0, 10);
	const niveis = await niveisAtivos(t);
	const meus = [];
	for (const n of niveis) {
		const aprov = await aprovadoresDoNivel(tit, n.id, hoje, t);
		for (const a of aprov.filter((x) => Number(x.usuario) === Number(usuarioId))) meus.push({ nivel: n, plena: a.plena === 'S', titular: a.titular });
	}
	return meus;
}

/**
 * Vínculo que permite decidir a etapa: aprovador do próprio nível da etapa ou, com alçada plena, de um nível igual ou
 * acima dela (decide sozinho até o próprio nível). Prefere o do próprio nível; entre os plenos, o de nível mais alto.
 */
function vinculoParaEtapa(meus, etapa) {
	const exato = meus.find((m) => m.nivel.id === Number(etapa.nivel_id));
	if (exato) return exato;
	const plenos = meus.filter((m) => m.plena && m.nivel.ordem >= Number(etapa.ordem)).sort((x, y) => y.nivel.ordem - x.nivel.ordem);
	return plenos[0] || null;
}

/**
 * Decide o título: acao 'aprovar' | 'reprovar'. ctx: { usuarioId, origem, ip, dispositivo, assinatura, motivo }.
 * Devolve { situacao, autorizado, proximo_nivel }.
 */
async function decidir(pagarId, acao, ctx, t) {
	if (!['aprovar', 'reprovar'].includes(acao)) throw new ErroAlcada(422, 'Ação inválida.');
	const motivo = String(ctx.motivo || '').trim();
	if (acao === 'reprovar' && !motivo) throw new ErroAlcada(422, 'Informe o motivo da reprovação.');
	const ap = await lerAprovacao(pagarId, t, true);
	if (!ap) throw new ErroAlcada(404, `O título ${pagarId} não está na aprovação por alçada.`);
	if (ap.reabrir === 'S') {
		await montarCadeia(pagarId, t, { origem: 'SISTEMA' });
		throw new ErroAlcada(409, 'O título foi alterado e a cadeia de aprovação foi refeita. Confira os dados e decida de novo.');
	}
	const nomes = { AP: 'já está autorizado a pagar', R: 'foi reprovado', X: 'está fora da aprovação (agrupado ou pago)' };
	if (!['A', 'P'].includes(ap.situacao)) throw new ErroAlcada(409, `O título ${pagarId} ${nomes[ap.situacao] || 'não está aguardando aprovação'}.`);
	const [etapa] = await b.consultar(`SELECT ID AS id, NIVEL_ID AS nivel_id, ORDEM AS ordem FROM ${FIN()}.aprovacao_etapa WHERE ID = :e AND SITUACAO = 'A'`, { e: ap.etapa_atual }, t);
	if (!etapa) throw new ErroAlcada(409, `O título ${pagarId} não tem etapa aguardando decisão.`);
	const tit = await lerTitulo(pagarId, t);
	if (!tit) throw new ErroAlcada(404, `O título ${pagarId} não foi encontrado.`);

	const meus = await vinculosDoUsuario(tit, ctx.usuarioId, t);
	const doNivel = vinculoParaEtapa(meus, etapa);
	if (!doNivel) throw new ErroAlcada(403, 'Você não é aprovador do nível que está decidindo este título (cadastro de aprovadores da alçada).');

	const agora = agoraTexto();
	const sit = acao === 'aprovar' ? 'S' : 'R';
	// Aprovador pleno de nível acima da etapa atual: a decisão fica na etapa do nível dele (quando está na cadeia) e as
	// etapas abaixo dela ficam dispensadas
	let alvo = etapa;
	if (doNivel.nivel.id !== Number(etapa.nivel_id)) {
		const [propria] = await b.consultar(`SELECT ID AS id, NIVEL_ID AS nivel_id, ORDEM AS ordem FROM ${FIN()}.aprovacao_etapa
			WHERE PAGAR_ID = :p AND CICLO = :c AND SITUACAO = 'A' AND NIVEL_ID = :n LIMIT 1`, { p: pagarId, c: ap.ciclo, n: doNivel.nivel.id }, t);
		if (propria) alvo = propria;
	}
	await b.executar(`UPDATE ${FIN()}.aprovacao_etapa SET SITUACAO = :s, DECIDIDO_POR = :u, DECIDIDO_EM = :a WHERE ID = :e`, { s: sit, u: ctx.usuarioId, a: agora, e: alvo.id }, t);
	const base = { pagarId, ciclo: ap.ciclo, nivelId: alvo.nivel_id, usuarioId: ctx.usuarioId, titularId: doNivel.titular, origem: ctx.origem, ip: ctx.ip,
		dispositivo: ctx.dispositivo, assinatura: ctx.assinatura, valor: tit.valor, fornecedor: tit.fornecedor, fornecedorNome: tit.fornecedor_nome, dataHora: agora };
	await registrarTrilha(t, { ...base, acao: acao === 'aprovar' ? 'APROVOU' : 'REPROVOU', motivo });

	if (acao === 'reprovar') {
		await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = 'R', ETAPA_ATUAL = 0, PRAZO_SLA = NULL, ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`, { a: agora, p: pagarId }, t);
		await b.executar(`UPDATE ${FIN()}.aprovacao_etapa SET SITUACAO = 'C' WHERE PAGAR_ID = :p AND CICLO = :c AND SITUACAO = 'A'`, { p: pagarId, c: ap.ciclo }, t);
		return { situacao: 'R', autorizado: false, proximo_nivel: null };
	}

	// Alçada plena: decide sozinho até o próprio nível (as etapas seguintes até ele ficam dispensadas)
	const plenas = meus.filter((m) => m.plena).map((m) => m.nivel.ordem);
	const limitePleno = plenas.length ? Math.max(...plenas) : 0;
	if (limitePleno) {
		const dispensadas = await b.consultar(`SELECT ID AS id, NIVEL_ID AS nivel_id FROM ${FIN()}.aprovacao_etapa WHERE PAGAR_ID = :p AND CICLO = :c AND SITUACAO = 'A' AND ORDEM <= :o`,
			{ p: pagarId, c: ap.ciclo, o: limitePleno }, t);
		for (const d of dispensadas) {
			await b.executar(`UPDATE ${FIN()}.aprovacao_etapa SET SITUACAO = 'D', DECIDIDO_POR = :u, DECIDIDO_EM = :a WHERE ID = :id`, { u: ctx.usuarioId, a: agora, id: d.id }, t);
			await registrarTrilha(t, { ...base, acao: 'DISPENSADO', nivelId: d.nivel_id, motivo: 'Aprovado por alçada plena de nível superior.' });
		}
	}

	const [proxima] = await b.consultar(`SELECT e.ID AS id, e.NIVEL_ID AS nivel_id, n.CODIGO AS codigo, n.HORAS_SLA AS horas_sla
		FROM ${FIN()}.aprovacao_etapa e JOIN ${FIN()}.alcada_nivel n ON n.ID = e.NIVEL_ID
		WHERE e.PAGAR_ID = :p AND e.CICLO = :c AND e.SITUACAO = 'A' ORDER BY e.ORDEM, e.ID LIMIT 1`, { p: pagarId, c: ap.ciclo }, t);
	if (proxima) {
		await b.executar(`UPDATE ${FIN()}.aprovacao_etapa SET INICIO = :a WHERE ID = :id`, { a: agora, id: proxima.id }, t);
		await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = 'A', ETAPA_ATUAL = :e, PRAZO_SLA = :prazo, ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`,
			{ e: proxima.id, prazo: somarHoras(agora, proxima.horas_sla), a: agora, p: pagarId }, t);
		const aprov = await aprovadoresDoNivel(tit, proxima.nivel_id, agora.slice(0, 10), t);
		await avisarAprovadores(tit, aprov, { codigo: proxima.codigo });
		return { situacao: 'A', autorizado: false, proximo_nivel: proxima.codigo };
	}

	// Cadeia concluída: autorizado a pagar
	await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = 'AP', ETAPA_ATUAL = 0, PRAZO_SLA = NULL, AUTORIZADO_EM = :a, ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`, { a: agora, p: pagarId }, t);
	const historico = b.ascii(`Autorizado a pagar pela aprovacao por alcada em ${b.dataBr(agora.slice(0, 10))} ${agora.slice(11, 16)}`);
	await comMotor(t, () => b.executar(`UPDATE ${FIN()}.ct_pagar SET LIBERADO_PAGAMENTO = 'S', DATA_APROVACAO = :a,
			HISTORICO = CONCAT(IF(HISTORICO IS NULL OR HISTORICO = '', '', CONCAT(HISTORICO, '\\r\\n')), :h) WHERE CODIGO = :p`, { a: agora, h: historico, p: pagarId }, t));
	await registrarTrilha(t, { ...base, acao: 'AUTORIZADO', usuarioId: 0, titularId: 0, origem: 'SISTEMA', ip: '', dispositivo: '', assinatura: '' });
	return { situacao: 'AP', autorizado: true, proximo_nivel: null };
}

/** Financeiro reenvia o título reprovado (ou sem aprovador) depois de corrigir: monta uma cadeia nova. */
async function reenviar(pagarId, ctx, t) {
	const ap = await lerAprovacao(pagarId, t, true);
	if (!ap) throw new ErroAlcada(404, `O título ${pagarId} não está na aprovação por alçada.`);
	if (ap.situacao === 'AP') throw new ErroAlcada(409, `O título ${pagarId} já está autorizado a pagar.`);
	if (ap.situacao === 'X') throw new ErroAlcada(409, `O título ${pagarId} está fora da aprovação (agrupado ou pago).`);
	return montarCadeia(pagarId, t, { usuarioId: ctx.usuarioId, origem: ctx.origem, motivo: String(ctx.motivo || '').trim() || 'Reenviado para aprovação.' });
}

// ---------- sincronização ----------

/**
 * Coloca no motor os títulos em aberto das empresas com a alçada ativa lançados desde a data de corte que ainda não
 * estão nele (ativação com data no passado) e (re)monta as cadeias pendentes (REABRIR = 'S').
 * Devolve { incluidos, montados, erros }.
 */
async function sincronizar({ limite = 300 } = {}) {
	const incluidos = await b.executar(`INSERT IGNORE INTO ${FIN()}.aprovacao_titulo (PAGAR_ID, FILIAL, SITUACAO, REABRIR, VALOR, FORNECEDOR, CRIADO_EM, ATUALIZADO_EM)
		SELECT p.CODIGO, p.FILIAL, 'A', 'S', p.VALOR, p.FORNECEDOR, NOW(), NOW()
		  FROM ${FIN()}.ct_pagar p
		  JOIN ${PRI()}.empresa_parametros e ON e.empresa_id = p.FILIAL AND e.alcada_ativa = 'S'
		  LEFT JOIN ${FIN()}.aprovacao_titulo a ON a.PAGAR_ID = p.CODIGO
		 WHERE a.PAGAR_ID IS NULL AND IFNULL(p.VALOR_PAGO, 0) = 0 AND p.PROVISAO <> 'S' AND IFNULL(p.AGRUP_DESTINO, 0) = 0
		   AND p.DATA_LANCAMENTO >= IFNULL(e.alcada_data_corte, CURDATE())`).catch((e) => { console.error('[Alçadas] inclusão:', e.message); return 0; });
	const pendentes = await b.consultar(`SELECT PAGAR_ID AS p FROM ${FIN()}.aprovacao_titulo WHERE REABRIR = 'S' ORDER BY PAGAR_ID LIMIT ${Number(limite) || 300}`);
	let montados = 0;
	const erros = [];
	for (const { p } of pendentes) {
		try {
			await b.emTransacao(null, (t) => montarCadeia(p, t));
			montados += 1;
		} catch (e) {
			erros.push({ titulo: p, erro: e.message });
		}
	}
	return { incluidos, montados, erros };
}

/** Título está no motor e ainda não foi autorizado? (para as conferências da baixa e da aprovação antiga) */
async function bloqueioDoTitulo(pagarId, t = null) {
	const ap = await lerAprovacao(pagarId, t);
	if (!ap || ap.situacao === 'AP' || ap.situacao === 'X') return null;
	const nomes = { A: 'aguardando aprovação', P: 'pendente de resposta na aprovação', R: 'reprovado na aprovação' };
	return { situacao: ap.situacao, mensagem: `O título a pagar ${pagarId} está ${nomes[ap.situacao] || 'na aprovação'} por alçada: a baixa e a liberação só depois de autorizado.` };
}

/**
 * Restante da baixa parcial de título autorizado: o título novo herda a autorização (entra no motor já AP).
 * Chame depois de inserir o título novo, na mesma transação (o insert com @alcada_motor = 1 não passa pelo gatilho).
 */
async function herdarAutorizacao(origemId, novoId, t) {
	const ap = await lerAprovacao(origemId, t);
	if (!ap) return;
	const agora = agoraTexto();
	await b.executar(`INSERT IGNORE INTO ${FIN()}.aprovacao_titulo (PAGAR_ID, FILIAL, SITUACAO, REABRIR, CICLO, NIVEL_EXIGIDO_ID, VALOR, FORNECEDOR, PLANO_ID, CENTRO_CUSTO_ID, PROJETO_ID, DADOS_BANCARIOS_HASH, CRIADO_EM, ATUALIZADO_EM, AUTORIZADO_EM)
		SELECT :novo, a.FILIAL, a.SITUACAO, 'N', a.CICLO, a.NIVEL_EXIGIDO_ID, p.VALOR, a.FORNECEDOR, a.PLANO_ID, a.CENTRO_CUSTO_ID, a.PROJETO_ID, a.DADOS_BANCARIOS_HASH, :ag, :ag, a.AUTORIZADO_EM
		  FROM ${FIN()}.aprovacao_titulo a JOIN ${FIN()}.ct_pagar p ON p.CODIGO = :novo WHERE a.PAGAR_ID = :origem`, { novo: novoId, origem: origemId, ag: agora }, t);
	await registrarTrilha(t, { pagarId: novoId, ciclo: ap.ciclo, acao: 'ENTRADA', motivo: `Restante da baixa parcial do título ${origemId} (herda a situação dele).`, detalhe: { origem: origemId, situacao: ap.situacao } });
}

module.exports = {
	_internos: { indicePorValor, hashDaLinha },
	ErroAlcada, comMotor, parametros, niveisAtivos, nivelExigido, aprovadoresDoNivel, lerTitulo, lerAprovacao, registrarTrilha, trilha,
	montarCadeia, cadeia, vinculosDoUsuario, vinculoParaEtapa, decidir, reenviar, sincronizar, bloqueioDoTitulo, herdarAutorizacao, agoraTexto,
};
