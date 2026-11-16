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
			DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, p.LIBERADO_PAGAMENTO AS liberado, IFNULL(p.COMPRADOR, 0) AS comprador,
			DATE_FORMAT(p.DATA_APROVACAO, '%Y-%m-%d %H:%i:%s') AS data_aprovacao,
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

// ---------- cartão corporativo com aprovação pela fatura ----------

/*
 * Cartão corporativo (Financeiro > Cartões corporativos) com APROVACAO_ALCADA = 'F' ("aprovação pela fatura"): as compras,
 * parcelas, encargos e tarifas do cartão ficam fora da alçada (SITUACAO 'X') e só o título da fatura fechada passa
 * pela aprovação. Vale para os itens já lançados no cartão e para o título que ainda vai ser trazido para ele (tipo de
 * pagamento ligado ao cartão, mesma empresa, lançado desde o início do controle e que não é o título de uma fatura nem
 * resultado de agrupamento). Com 'T' (padrão, "aprovação a cada título") nada muda. O gatilho de ct_pagar continua
 * pondo todo título novo na fila; é a montagem da cadeia que tira estes (sem cadeia, sem aviso aos aprovadores).
 */
const SQL_CARTAO_PELA_FATURA = () => `SELECT 1 AS sim FROM ${FIN()}.cartao_corporativo cc
	 WHERE cc.APROVACAO_ALCADA = 'F' AND (
	       EXISTS (SELECT 1 FROM ${FIN()}.cartao_fatura_item i JOIN ${FIN()}.cartao_fatura f ON f.ID = i.FATURA_ID WHERE i.TITULO_ID = :p AND f.CARTAO_ID = cc.ID)
	    OR EXISTS (SELECT 1 FROM ${FIN()}.ct_pagar p WHERE p.CODIGO = :p AND p.TIPO_PAGAMENTO = cc.TIPO_PAGAMENTO_ID AND p.FILIAL = cc.FILIAL AND cc.ATIVO = 'S'
	                 AND IFNULL(p.AGRUP_ORIGEM, 0) = 0 AND p.DATA_LANCAMENTO >= cc.DATA_INICIO
	                 AND NOT EXISTS (SELECT 1 FROM ${FIN()}.cartao_fatura x WHERE x.TITULO_ID = p.CODIGO)))
	 LIMIT 1`;

/** O título é compra/encargo de cartão com aprovação pela fatura? (base sem as tabelas/coluna: não) */
async function foraPeloCartao(pagarId, t = null) {
	const [r] = await b.consultar(SQL_CARTAO_PELA_FATURA(), { p: Number(pagarId) || 0 }, t)
		.catch((e) => (semTabela(e) || /Unknown column|ER_BAD_FIELD_ERROR/i.test(`${(e && e.original && e.original.code) || ''} ${(e && e.message) || ''}`) ? [] : Promise.reject(e)));
	return !!r;
}

/**
 * Tira da fila os títulos lançados/trazidos para um cartão com aprovação pela fatura (na transação de quem grava):
 * SITUACAO 'X', etapas abertas canceladas e a trilha com o motivo. Título sem aprovação (empresa sem alçada) fica como está.
 */
async function retirarPeloCartao(pagarIds, t, { motivo = 'Compra de cartão corporativo com aprovação pela fatura: só o título da fatura passa pela alçada.' } = {}) {
	const lista = [...new Set((pagarIds || []).map(Number).filter((x) => x > 0))];
	if (!lista.length) return 0;
	let fila;
	try {
		fila = await b.consultar(`SELECT PAGAR_ID AS p, CICLO AS ciclo FROM ${FIN()}.aprovacao_titulo WHERE PAGAR_ID IN (:lista) AND SITUACAO <> 'X'`, { lista }, t);
	} catch (e) {
		if (semTabela(e)) return 0;
		throw e;
	}
	if (!fila.length) return 0;
	const ids = fila.map((x) => Number(x.p));
	const agora = agoraTexto();
	await b.executar(`UPDATE ${FIN()}.aprovacao_etapa SET SITUACAO = 'C' WHERE PAGAR_ID IN (:ids) AND SITUACAO = 'A'`, { ids }, t);
	await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = 'X', REABRIR = 'N', ETAPA_ATUAL = 0, PRAZO_SLA = NULL, ATUALIZADO_EM = :a WHERE PAGAR_ID IN (:ids)`, { a: agora, ids }, t);
	for (const x of fila) await registrarTrilha(t, { pagarId: Number(x.p), ciclo: x.ciclo, acao: 'FORA', motivo });
	return ids.length;
}

/**
 * Mudou o modo de aprovação do cartão: os títulos dos itens ainda em aberto e fora de agrupamento (menos o saldo levado)
 * voltam para a montagem da cadeia (REABRIR), que decide pelo modo novo.
 */
async function reavaliarCartao(cartaoId, t) {
	return b.executar(`UPDATE ${FIN()}.aprovacao_titulo a
		  JOIN ${FIN()}.cartao_fatura_item i ON i.TITULO_ID = a.PAGAR_ID AND i.TIPO <> 'saldo'
		  JOIN ${FIN()}.cartao_fatura f ON f.ID = i.FATURA_ID AND f.CARTAO_ID = :c
		  JOIN ${FIN()}.ct_pagar p ON p.CODIGO = a.PAGAR_ID AND IFNULL(p.VALOR_PAGO, 0) = 0 AND IFNULL(p.AGRUP_DESTINO, 0) = 0
		   SET a.REABRIR = 'S', a.ATUALIZADO_EM = NOW()`, { c: Number(cartaoId) || 0 }, t)
		.catch((e) => (semTabela(e) ? 0 : Promise.reject(e)));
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
	// Compra de cartão corporativo com aprovação pela fatura: fora da alçada (só o título da fatura é aprovado)
	if (await foraPeloCartao(pagarId, t)) {
		await retirarPeloCartao([pagarId], t);
		await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET REABRIR = 'N' WHERE PAGAR_ID = :p`, { p: pagarId }, t);
		return lerAprovacao(pagarId, t);
	}

	const ciclo = (Number(ap.ciclo) || 0) + 1;
	await b.executar(`UPDATE ${FIN()}.aprovacao_etapa SET SITUACAO = 'C' WHERE PAGAR_ID = :p AND SITUACAO = 'A'`, { p: pagarId }, t);
	await b.executar(`UPDATE ${FIN()}.aprovacao_pendencia SET SITUACAO = 'E' WHERE PAGAR_ID = :p AND SITUACAO = 'A'`, { p: pagarId }, t).catch(() => {});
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
			DADOS_BANCARIOS_HASH = :h, AUTORIZADO_EM = NULL, SLA_ALERTADO_EM = NULL, VENC_ALERTADO_EM = NULL, DESFAZER = NULL, ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`, {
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

/** Aviso no sino (avisoslog) e push no aplicativo (services/financeiro/alcada/push.js; sem credencial, só o sino). */
async function notificar(usuarioId, dados) {
	await notificacao.criar(usuarioId, dados);
	await require('./push').enviarUsuario(usuarioId, {
		titulo: dados.titulo, mensagem: dados.mensagem,
		dados: { tipo: 'ALCADA', link: dados.link || '', codigo: dados.registroId || '' },
	});
}

async function avisarAprovadores(tit, aprovadores, nivel) {
	for (const a of aprovadores) {
		await notificar(a.usuario, {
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
	const { ap, etapa, tit, meus, doNivel } = await exigirDecisor(pagarId, ctx, t);
	let motivoFinal = motivo;
	if (acao === 'aprovar') motivoFinal = await conferirDocumentoFiscal(pagarId, tit, ctx, t);
	const antes = await estadoParaDesfazer(pagarId, ap, t);
	const agora = agoraTexto();
	const r = await aplicarDecisao({ pagarId, acao, ctx, t, ap, etapa, tit, meus, doNivel, motivo: motivoFinal, agora });
	const desfazerAte = await guardarDesfazer(pagarId, acao, ctx.usuarioId, antes, agora, t);
	return { ...r, desfazer_ate: desfazerAte };
}

/**
 * Documento fiscal ausente (nenhum anexo, XML ou foto da nota): pelo parâmetro da empresa alcada_documento_ausente,
 * B bloqueia a aprovação e J exige justificativa (ctx.justificativa), que vai para a trilha. Devolve o texto da trilha.
 */
async function conferirDocumentoFiscal(pagarId, tit, ctx, t) {
	const docs = await require('./anexos').listar(pagarId, t);
	if (docs.length) return '';
	const regra = (await parametros(tit.filial, t)).documento_ausente;
	if (regra === 'B') {
		throw new ErroAlcada(422, 'O título não tem documento fiscal (nota, XML ou boleto) anexado: a aprovação fica bloqueada até anexar.', { codigo: 'sem_documento' });
	}
	const justificativa = String(ctx.justificativa || '').trim();
	if (justificativa.length < 5) {
		throw new ErroAlcada(422, 'O título não tem documento fiscal anexado: escreva a justificativa para aprovar.', { codigo: 'justificativa_documento' });
	}
	return `Sem documento fiscal: ${justificativa.slice(0, 900)}`;
}

/** O usuário decide o título sozinho (alçada plena em nível igual ou acima do exigido)? Para a seleção múltipla. */
async function decideSozinho(pagarId, usuarioId, t = null) {
	const ap = await lerAprovacao(pagarId, t);
	if (!ap || ap.situacao !== 'A' || ap.reabrir === 'S') return false;
	const tit = await lerTitulo(pagarId, t);
	if (!tit) return false;
	const [nx] = await b.consultar(`SELECT ORDEM AS ordem FROM ${FIN()}.alcada_nivel WHERE ID = :n`, { n: ap.nivel_exigido_id }, t);
	if (!nx) return false;
	return (await vinculosDoUsuario(tit, usuarioId, t)).some((m) => m.plena && m.nivel.ordem >= Number(nx.ordem));
}

/**
 * Confere se o título está aguardando decisão e se o usuário decide a etapa atual (próprio nível ou plena acima).
 * Devolve { ap, etapa, tit, meus, doNivel } com o título travado.
 */
async function exigirDecisor(pagarId, ctx, t) {
	const ap = await lerAprovacao(pagarId, t, true);
	if (!ap) throw new ErroAlcada(404, `O título ${pagarId} não está na aprovação por alçada.`);
	// Título alterado: a sincronização (a cada 2 minutos ou no próximo acesso à fila) refaz a cadeia
	if (ap.reabrir === 'S') throw new ErroAlcada(409, 'O título foi alterado e a cadeia de aprovação está sendo refeita. Atualize a tela em instantes e confira os dados antes de decidir.');
	const nomes = { AP: 'já está autorizado a pagar', R: 'foi reprovado', X: 'está fora da aprovação (agrupado ou pago)' };
	if (!['A', 'P'].includes(ap.situacao)) throw new ErroAlcada(409, `O título ${pagarId} ${nomes[ap.situacao] || 'não está aguardando aprovação'}.`);
	const [etapa] = await b.consultar(`SELECT ID AS id, NIVEL_ID AS nivel_id, ORDEM AS ordem FROM ${FIN()}.aprovacao_etapa WHERE ID = :e AND SITUACAO = 'A'`, { e: ap.etapa_atual }, t);
	if (!etapa) throw new ErroAlcada(409, `O título ${pagarId} não tem etapa aguardando decisão.`);
	const tit = await lerTitulo(pagarId, t);
	if (!tit) throw new ErroAlcada(404, `O título ${pagarId} não foi encontrado.`);

	const meus = await vinculosDoUsuario(tit, ctx.usuarioId, t);
	const doNivel = vinculoParaEtapa(meus, etapa);
	if (!doNivel) throw new ErroAlcada(403, 'Você não é aprovador do nível que está decidindo este título (cadastro de aprovadores da alçada).');
	return { ap, etapa, tit, meus, doNivel };
}

async function aplicarDecisao({ pagarId, acao, ctx, t, ap, etapa, tit, meus, doNivel, motivo, agora }) {
	const sit = acao === 'aprovar' ? 'S' : 'R';
	// Decidido com dúvida em aberto (pendente): a dúvida fica encerrada sem resposta
	await b.executar(`UPDATE ${FIN()}.aprovacao_pendencia SET SITUACAO = 'E' WHERE PAGAR_ID = :p AND SITUACAO = 'A'`, { p: pagarId }, t);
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
		await avisar(await usuariosFinanceiro(t), {
			titulo: `Título a pagar ${tit.codigo} reprovado na alçada`,
			mensagem: `${tit.fornecedor_nome || 'Fornecedor'} — R$ ${b.moeda(tit.valor)}. Motivo: ${motivo}. Corrija e reenvie para aprovação.`,
			tit,
		});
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
		await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = 'A', ETAPA_ATUAL = :e, PRAZO_SLA = :prazo, SLA_ALERTADO_EM = NULL, ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`,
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


// ---------- avisos ----------

/** Usuários do Financeiro: ativos com a permissão 1022.02 (Reenviar para aprovação) marcada. */
async function usuariosFinanceiro(t = null) {
	const linhas = await b.consultar(`SELECT DISTINCT p.VENDEDOR AS usuario FROM ${PRI()}.permissoes p JOIN ${PUB()}.cad_vend v ON v.CODIGO = p.VENDEDOR
		WHERE p.OPCOES = '1022.02' AND ${SQL_USUARIO_ATIVO}`, {}, t).catch(() => []);
	return linhas.map((l) => Number(l.usuario));
}

async function avisar(usuarios, { titulo, mensagem, tit, link }) {
	for (const u of [...new Set((usuarios || []).map(Number).filter((x) => x > 0))]) {
		await notificar(u, {
			tipo: 'ALCADA', titulo, mensagem, link: link || `financial/payments?codigo=${tit.codigo}`,
			registroTabela: tit ? 'ct_pagar' : '', registroId: tit ? tit.codigo : '',
		}).catch(() => {});
	}
}

// ---------- desfazer ----------

const JANELA_DESFAZER_S = 10;

/** Estado do título antes de uma ação (para o desfazer). */
async function estadoParaDesfazer(pagarId, ap, t) {
	const etapas = await b.consultar(`SELECT ID AS id, SITUACAO AS situacao, DECIDIDO_POR AS decidido_por,
			DATE_FORMAT(DECIDIDO_EM, '%Y-%m-%d %H:%i:%s') AS decidido_em, DATE_FORMAT(INICIO, '%Y-%m-%d %H:%i:%s') AS inicio
		FROM ${FIN()}.aprovacao_etapa WHERE PAGAR_ID = :p AND CICLO = :c`, { p: pagarId, c: ap.ciclo }, t);
	const [x] = await b.consultar(`SELECT a.SITUACAO AS situacao, a.ETAPA_ATUAL AS etapa_atual, DATE_FORMAT(a.PRAZO_SLA, '%Y-%m-%d %H:%i:%s') AS prazo_sla,
			DATE_FORMAT(a.AUTORIZADO_EM, '%Y-%m-%d %H:%i:%s') AS autorizado_em, DATE_FORMAT(a.SLA_ALERTADO_EM, '%Y-%m-%d %H:%i:%s') AS sla_alertado_em,
			p.LIBERADO_PAGAMENTO AS liberado, DATE_FORMAT(p.DATA_APROVACAO, '%Y-%m-%d %H:%i:%s') AS data_aprovacao
		FROM ${FIN()}.aprovacao_titulo a JOIN ${FIN()}.ct_pagar p ON p.CODIGO = a.PAGAR_ID WHERE a.PAGAR_ID = :p`, { p: pagarId }, t);
	const pendencias = await b.consultar(`SELECT ID AS id, SITUACAO AS situacao FROM ${FIN()}.aprovacao_pendencia WHERE PAGAR_ID = :p AND SITUACAO = 'A'`, { p: pagarId }, t);
	return { ciclo: ap.ciclo, etapas, titulo: x, pendencias };
}

async function guardarDesfazer(pagarId, acao, usuarioId, estado, agora, t, extra = {}) {
	const dados = { acao, usuario: Number(usuarioId), em: agora, ate: somarHoras(agora, JANELA_DESFAZER_S / 3600), estado, ...extra };
	await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET DESFAZER = :d WHERE PAGAR_ID = :p`, { d: JSON.stringify(dados), p: pagarId }, t);
	return dados.ate;
}

/**
 * Desfaz a última ação (aprovar, reprovar ou pendente) do próprio usuário em até 10 s (com 3 s de folga para a rede).
 * Depois disso, só reenviando o título (nova cadeia). Título já baixado não volta.
 */
async function desfazer(pagarId, ctx, t) {
	const ap = await lerAprovacao(pagarId, t, true);
	if (!ap) throw new ErroAlcada(404, `O título ${pagarId} não está na aprovação por alçada.`);
	const [linha] = await b.consultar(`SELECT DESFAZER AS d FROM ${FIN()}.aprovacao_titulo WHERE PAGAR_ID = :p`, { p: pagarId }, t);
	let d = null;
	try { d = linha && linha.d ? JSON.parse(linha.d) : null; } catch (e) { d = null; }
	if (!d) throw new ErroAlcada(409, 'Não há ação para desfazer neste título.');
	if (Number(d.usuario) !== Number(ctx.usuarioId)) throw new ErroAlcada(409, 'A última ação deste título não foi sua: não dá para desfazer.');
	const agora = agoraTexto();
	if (agora > somarHoras(d.ate, 3 / 3600)) throw new ErroAlcada(409, `O prazo para desfazer (${JANELA_DESFAZER_S} segundos) acabou. Para mudar a decisão, o Financeiro reenvia o título para aprovação.`);
	const tit = await lerTitulo(pagarId, t);
	if (!tit) throw new ErroAlcada(404, `O título ${pagarId} não foi encontrado.`);
	if (tit.valor_pago > 0) throw new ErroAlcada(409, `O título ${pagarId} já foi baixado: a autorização não pode ser desfeita.`);
	const e = d.estado;
	for (const x of e.etapas) {
		await b.executar(`UPDATE ${FIN()}.aprovacao_etapa SET SITUACAO = :s, DECIDIDO_POR = :u, DECIDIDO_EM = :de, INICIO = :i WHERE ID = :id`,
			{ s: x.situacao, u: x.decidido_por, de: x.decidido_em, i: x.inicio, id: x.id }, t);
	}
	const T = e.titulo;
	await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = :s, ETAPA_ATUAL = :e, PRAZO_SLA = :prazo, AUTORIZADO_EM = :aut, SLA_ALERTADO_EM = :sla,
			DESFAZER = NULL, ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`,
	{ s: T.situacao, e: T.etapa_atual, prazo: T.prazo_sla, aut: T.autorizado_em, sla: T.sla_alertado_em, a: agora, p: pagarId }, t);
	await b.executar(`UPDATE ${FIN()}.aprovacao_pendencia SET SITUACAO = 'C' WHERE PAGAR_ID = :p AND ID = :id`, { p: pagarId, id: Number(d.pendencia_criada) || 0 }, t);
	const abertas = (e.pendencias || []).map((x) => x.id);
	if (abertas.length) await b.executar(`UPDATE ${FIN()}.aprovacao_pendencia SET SITUACAO = 'A' WHERE ID IN (:ids)`, { ids: abertas }, t);
	if (tit.liberado !== T.liberado) {
		const historico = b.ascii(`Autorizacao por alcada desfeita em ${b.dataBr(agora.slice(0, 10))} ${agora.slice(11, 16)}`);
		await comMotor(t, () => b.executar(`UPDATE ${FIN()}.ct_pagar SET LIBERADO_PAGAMENTO = :l, DATA_APROVACAO = :da,
				HISTORICO = CONCAT(IF(HISTORICO IS NULL OR HISTORICO = '', '', CONCAT(HISTORICO, '\\r\\n')), :h) WHERE CODIGO = :p`,
		{ l: T.liberado, da: T.data_aprovacao, h: historico, p: pagarId }, t));
	}
	const nomes = { aprovar: 'aprovação', reprovar: 'reprovação', pendente: 'envio para pendente' };
	await registrarTrilha(t, { pagarId, ciclo: ap.ciclo, acao: 'DESFEZ', usuarioId: ctx.usuarioId, origem: ctx.origem, ip: ctx.ip, dispositivo: ctx.dispositivo,
		valor: tit.valor, fornecedor: tit.fornecedor, fornecedorNome: tit.fornecedor_nome, motivo: `Desfeita a ${nomes[d.acao] || d.acao} de ${d.em.slice(11, 19)}.`, dataHora: agora });
	return lerAprovacao(pagarId, t);
}

// ---------- pendente (dúvida) ----------

const GRUPOS_DESTINO = { FINANCEIRO: 'Financeiro', COMPRADOR: 'Comprador do título' };

/** Opções de destinatário da dúvida para o título (a tela também deixa escolher uma pessoa: U:<código>). */
async function destinatarios(pagarId, t = null) {
	const tit = await lerTitulo(pagarId, t);
	if (!tit) return [];
	const lista = [{ codigo: 'FINANCEIRO', rotulo: 'Financeiro', pessoas: (await usuariosFinanceiro(t)).length }];
	if (tit.comprador > 0) {
		const [c] = await b.consultar(`SELECT TRIM(NOME) AS nome FROM ${PUB()}.cad_vend v WHERE v.CODIGO = :c AND ${SQL_USUARIO_ATIVO}`, { c: tit.comprador }, t);
		if (c) lista.push({ codigo: 'COMPRADOR', rotulo: `Comprador: ${c.nome}`, pessoas: 1 });
	}
	return lista;
}

/** Destinatário escolhido → { codigo, rotulo, usuarios, pessoa }. */
async function resolverDestinatario(codigo, tit, t) {
	const c = String(codigo || '').trim().toUpperCase();
	if (c === 'FINANCEIRO') {
		const usuarios = await usuariosFinanceiro(t);
		if (!usuarios.length) throw new ErroAlcada(422, 'Ninguém do Financeiro tem a permissão "Reenviar para aprovação" (1022.02) para receber a dúvida. Escolha uma pessoa.');
		return { codigo: c, rotulo: 'Financeiro', usuarios, pessoa: 0 };
	}
	if (c === 'COMPRADOR') {
		if (!(tit.comprador > 0)) throw new ErroAlcada(422, 'O título não tem comprador. Escolha outro destinatário.');
		return { codigo: c, rotulo: GRUPOS_DESTINO.COMPRADOR, usuarios: [tit.comprador], pessoa: tit.comprador };
	}
	const m = c.match(/^U:(\d+)$/);
	if (m) {
		const [u] = await b.consultar(`SELECT v.CODIGO AS codigo, TRIM(v.NOME) AS nome FROM ${PUB()}.cad_vend v WHERE v.CODIGO = :c AND ${SQL_USUARIO_ATIVO}`, { c: Number(m[1]) }, t);
		if (!u) throw new ErroAlcada(422, 'Destinatário não encontrado ou inativo.');
		return { codigo: `U:${u.codigo}`, rotulo: u.nome, usuarios: [u.codigo], pessoa: u.codigo };
	}
	throw new ErroAlcada(422, 'Escolha para quem vai a dúvida (Financeiro, comprador ou uma pessoa).');
}

/**
 * Envia o título para pendente: grava a dúvida, o destinatário e o prazo de retorno. O título sai da fila "A aprovar"
 * do aprovador, mas o SLA continua correndo. dados: { duvida, destinatario, prazo? (AAAA-MM-DD HH:MM) }.
 */
async function pendente(pagarId, dados, ctx, t) {
	const duvida = String((dados && dados.duvida) || '').trim();
	if (!duvida) throw new ErroAlcada(422, 'Escreva a dúvida.');
	if (duvida.length > 1000) throw new ErroAlcada(422, 'A dúvida deve ter até 1000 caracteres.');
	const { ap, etapa, tit, doNivel } = await exigirDecisor(pagarId, ctx, t);
	if (ap.situacao === 'P') throw new ErroAlcada(409, `O título ${pagarId} já tem uma dúvida em aberto.`);
	const destino = await resolverDestinatario(dados && dados.destinatario, tit, t);
	const agora = agoraTexto();
	let prazo = String((dados && dados.prazo) || '').trim().replace('T', ' ');
	if (prazo) {
		if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(prazo)) throw new ErroAlcada(422, 'Prazo de retorno inválido.');
		if (prazo.length === 16) prazo += ':00';
		if (prazo <= agora) throw new ErroAlcada(422, 'O prazo de retorno precisa ser no futuro.');
	} else {
		prazo = somarHoras(agora, (await parametros(tit.filial, t)).prazo_pendente_horas);
	}
	const antes = await estadoParaDesfazer(pagarId, ap, t);
	const id = await b.inserir(`INSERT INTO ${FIN()}.aprovacao_pendencia (PAGAR_ID, ETAPA_ID, SITUACAO, CRIADO_POR, CRIADO_EM, DUVIDA, DESTINATARIO, DESTINATARIO_ID, PRAZO)
		VALUES (:p, :e, 'A', :u, :a, :d, :dest, :pessoa, :prazo)`,
	{ p: pagarId, e: etapa.id, u: ctx.usuarioId, a: agora, d: duvida, dest: destino.codigo.slice(0, 30), pessoa: destino.pessoa, prazo }, t);
	await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = 'P', ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`, { a: agora, p: pagarId }, t);
	await registrarTrilha(t, { pagarId, ciclo: ap.ciclo, acao: 'PENDENTE', nivelId: etapa.nivel_id, usuarioId: ctx.usuarioId, titularId: doNivel.titular,
		origem: ctx.origem, ip: ctx.ip, dispositivo: ctx.dispositivo, assinatura: ctx.assinatura, valor: tit.valor, fornecedor: tit.fornecedor,
		fornecedorNome: tit.fornecedor_nome, motivo: duvida, detalhe: { destinatario: destino.rotulo, prazo }, dataHora: agora });
	const desfazerAte = await guardarDesfazer(pagarId, 'pendente', ctx.usuarioId, antes, agora, t, { pendencia_criada: id });
	const [quem] = await b.consultar(`SELECT TRIM(NOME) AS nome FROM ${PUB()}.cad_vend WHERE CODIGO = :u`, { u: ctx.usuarioId }, t);
	await avisar(destino.usuarios, {
		titulo: `Dúvida na aprovação do título a pagar ${tit.codigo}`,
		mensagem: `${(quem && quem.nome) || 'O aprovador'} pergunta: "${duvida}" — responda até ${b.dataBr(prazo.slice(0, 10))} ${prazo.slice(11, 16)}. ${tit.fornecedor_nome || ''} R$ ${b.moeda(tit.valor)}.`,
		tit,
	});
	return { situacao: 'P', pendencia: id, prazo, destinatario: destino.rotulo, desfazer_ate: desfazerAte };
}

/** Dúvida em aberto do título (para a tela e o aplicativo). */
async function pendenciaAberta(pagarId, t = null) {
	const [p] = await b.consultar(`SELECT pd.ID AS id, pd.DUVIDA AS duvida, pd.DESTINATARIO AS destinatario, pd.DESTINATARIO_ID AS destinatario_id,
			DATE_FORMAT(pd.PRAZO, '%Y-%m-%d %H:%i:%s') AS prazo, pd.CRIADO_POR AS criado_por, TRIM(v.NOME) AS criado_por_nome,
			DATE_FORMAT(pd.CRIADO_EM, '%Y-%m-%d %H:%i:%s') AS criado_em, TRIM(d.NOME) AS destinatario_nome
		FROM ${FIN()}.aprovacao_pendencia pd LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = pd.CRIADO_POR LEFT JOIN ${PUB()}.cad_vend d ON d.CODIGO = pd.DESTINATARIO_ID
		WHERE pd.PAGAR_ID = :p AND pd.SITUACAO = 'A' ORDER BY pd.ID DESC LIMIT 1`, { p: pagarId }, t).catch(() => []);
	if (!p) return null;
	return { ...p, destinatario_rotulo: GRUPOS_DESTINO[p.destinatario] || p.destinatario_nome || p.destinatario, vencida: p.prazo < agoraTexto() };
}

/** O usuário pode responder a dúvida: é destinatário dela, ou tem 1022.02 (ctx.financeiro). */
async function podeResponder(pend, tit, ctx, t) {
	if (ctx.financeiro) return true;
	const destino = await resolverDestinatario(pend.destinatario, tit, t).catch(() => ({ usuarios: [] }));
	return destino.usuarios.map(Number).includes(Number(ctx.usuarioId));
}

/** Responde a dúvida: o título volta para a fila "A aprovar" do aprovador, que recebe aviso. */
async function responder(pagarId, dados, ctx, t) {
	const resposta = String((dados && dados.resposta) || '').trim();
	if (!resposta) throw new ErroAlcada(422, 'Escreva a resposta.');
	if (resposta.length > 1000) throw new ErroAlcada(422, 'A resposta deve ter até 1000 caracteres.');
	const ap = await lerAprovacao(pagarId, t, true);
	if (!ap) throw new ErroAlcada(404, `O título ${pagarId} não está na aprovação por alçada.`);
	if (ap.situacao !== 'P') throw new ErroAlcada(409, `O título ${pagarId} não tem dúvida em aberto.`);
	const pend = await pendenciaAberta(pagarId, t);
	if (!pend) throw new ErroAlcada(409, `O título ${pagarId} não tem dúvida em aberto.`);
	const tit = await lerTitulo(pagarId, t);
	if (!(await podeResponder(pend, tit, ctx, t))) throw new ErroAlcada(403, 'Só o destinatário da dúvida ou o Financeiro (1022.02) responde.');
	const agora = agoraTexto();
	await b.executar(`UPDATE ${FIN()}.aprovacao_pendencia SET SITUACAO = 'R', RESPOSTA = :r, RESPONDIDO_POR = :u, RESPONDIDO_EM = :a WHERE ID = :id`,
		{ r: resposta, u: ctx.usuarioId, a: agora, id: pend.id }, t);
	await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SITUACAO = 'A', DESFAZER = NULL, ATUALIZADO_EM = :a WHERE PAGAR_ID = :p`, { a: agora, p: pagarId }, t);
	await registrarTrilha(t, { pagarId, ciclo: ap.ciclo, acao: 'RESPONDEU', usuarioId: ctx.usuarioId, origem: ctx.origem, ip: ctx.ip, dispositivo: ctx.dispositivo,
		valor: tit.valor, fornecedor: tit.fornecedor, fornecedorNome: tit.fornecedor_nome, motivo: resposta, detalhe: { duvida: pend.duvida }, dataHora: agora });
	await avisar([pend.criado_por], {
		titulo: `Dúvida respondida: título a pagar ${tit.codigo}`,
		mensagem: `Resposta: "${resposta}". O título voltou para a sua fila de aprovação.`,
		tit,
	});
	return { situacao: 'A' };
}

// ---------- alertas (rotina agendada) ----------

/**
 * Alertas da aprovação (no sino, um resumo por pessoa e por assunto, no máximo uma vez a cada 24 h por título):
 * - prazo de decisão (SLA) vencido: aprovadores da etapa atual e Financeiro;
 * - vencimento hoje/amanhã ou vencido sem autorização: aprovadores da etapa atual (A/P) e Financeiro (A/P/R);
 * - dúvida com prazo de retorno vencido: quem perguntou, destinatários e Financeiro.
 */
async function alertar() {
	const agora = agoraTexto();
	const hoje = agora.slice(0, 10);
	const financeiro = await usuariosFinanceiro();
	const caixas = new Map();
	const anotar = (usuarios, assunto, item) => {
		for (const u of [...new Set(usuarios.map(Number).filter((x) => x > 0))]) {
			if (!caixas.has(u)) caixas.set(u, { sla: [], venc: [], pend: [] });
			caixas.get(u)[assunto].push(item);
		}
	};
	const aprovadoresAtuais = async (pagarId, etapaId) => {
		const tit = await lerTitulo(pagarId);
		const [e] = await b.consultar(`SELECT NIVEL_ID AS nivel_id FROM ${FIN()}.aprovacao_etapa WHERE ID = :e`, { e: etapaId });
		return { tit, aprov: tit && e ? (await aprovadoresDoNivel(tit, e.nivel_id, hoje)).map((a) => a.usuario) : [] };
	};
	const descricao = (tit) => `${tit.codigo} ${tit.fornecedor_nome || ''} R$ ${b.moeda(tit.valor)} venc. ${b.dataBr(tit.vencimento)}`.trim();

	const sla = await b.consultar(`SELECT PAGAR_ID AS p, ETAPA_ATUAL AS e FROM ${FIN()}.aprovacao_titulo
		WHERE SITUACAO IN ('A', 'P') AND REABRIR = 'N' AND PRAZO_SLA < :a AND (SLA_ALERTADO_EM IS NULL OR SLA_ALERTADO_EM < :ontem) LIMIT 500`,
	{ a: agora, ontem: somarHoras(agora, -24) });
	for (const x of sla) {
		const { tit, aprov } = await aprovadoresAtuais(x.p, x.e);
		if (tit) anotar([...aprov, ...financeiro], 'sla', descricao(tit));
		await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET SLA_ALERTADO_EM = :a WHERE PAGAR_ID = :p`, { a: agora, p: x.p });
	}

	const venc = await b.consultar(`SELECT a.PAGAR_ID AS p, a.ETAPA_ATUAL AS e, a.SITUACAO AS s FROM ${FIN()}.aprovacao_titulo a JOIN ${FIN()}.ct_pagar c ON c.CODIGO = a.PAGAR_ID
		WHERE a.SITUACAO IN ('A', 'P', 'R') AND c.VALOR_PAGO = 0 AND c.VENCIMENTO <= DATE_ADD(:hoje, INTERVAL 1 DAY)
		  AND (a.VENC_ALERTADO_EM IS NULL OR a.VENC_ALERTADO_EM < :ontem) LIMIT 500`, { hoje, ontem: somarHoras(agora, -24) });
	for (const x of venc) {
		const { tit, aprov } = await aprovadoresAtuais(x.p, x.e);
		if (tit) anotar([...(x.s === 'R' ? [] : aprov), ...financeiro], 'venc', descricao(tit));
		await b.executar(`UPDATE ${FIN()}.aprovacao_titulo SET VENC_ALERTADO_EM = :a WHERE PAGAR_ID = :p`, { a: agora, p: x.p });
	}

	const pend = await b.consultar(`SELECT ID AS id, PAGAR_ID AS p, CRIADO_POR AS criado_por, DESTINATARIO AS destinatario FROM ${FIN()}.aprovacao_pendencia
		WHERE SITUACAO = 'A' AND PRAZO < :a AND (ALERTADO_EM IS NULL OR ALERTADO_EM < :ontem) LIMIT 500`, { a: agora, ontem: somarHoras(agora, -24) });
	for (const x of pend) {
		const tit = await lerTitulo(x.p);
		if (tit) {
			const destino = await resolverDestinatario(x.destinatario, tit).catch(() => ({ usuarios: [] }));
			anotar([x.criado_por, ...destino.usuarios, ...financeiro], 'pend', descricao(tit));
		}
		await b.executar(`UPDATE ${FIN()}.aprovacao_pendencia SET ALERTADO_EM = :a WHERE ID = :id`, { a: agora, id: x.id });
	}

	const TEXTOS = {
		sla: ['título(s) com prazo de decisão vencido na alçada', 'financial/payments?alcada=aguardando'],
		venc: ['título(s) vencendo sem autorização da alçada', 'financial/payments?alcada=aguardando'],
		pend: ['dúvida(s) da alçada sem resposta no prazo', 'financial/payments?alcada=pendentes'],
	};
	let avisos = 0;
	for (const [u, cx] of caixas) {
		for (const [assunto, itens] of Object.entries(cx)) {
			if (!itens.length) continue;
			const [texto, link] = TEXTOS[assunto];
			await notificar(u, {
				tipo: 'ALCADA', titulo: `${itens.length} ${texto}`, link,
				mensagem: itens.slice(0, 5).join('; ') + (itens.length > 5 ? ` e mais ${itens.length - 5}.` : '.'),
			}).catch(() => {});
			avisos += 1;
		}
	}
	return { sla: sla.length, vencimento: venc.length, pendencias: pend.length, avisos };
}

// ---------- visibilidade para o aprovador ----------

/**
 * Títulos que o usuário enxerga por ser da cadeia, mesmo sem 115.23 (Visualizar pagamento sem aprovação): aqueles em que
 * ele é aprovador vigente (direto, substituto ou pleno acima) de alguma etapa do ciclo atual (A, P ou R), em que já agiu
 * (trilha) ou que têm dúvida endereçada a ele (pessoa ou comprador do título). Com `pagarId`, confere só aquele título.
 * Base sem as tabelas da alçada: lista vazia.
 */
/**
 * Vínculos vigentes do usuário :u (diretos e como substituto de titular afastado): NIVEL_ID, FILIAL, CENTRO_CUSTO_ID,
 * PROJETO_ID, PLENA e ORDEM do nível. Use como tabela derivada com o parâmetro :u.
 */
function sqlVinculos() {
	return `SELECT ap.NIVEL_ID, ap.FILIAL, ap.CENTRO_CUSTO_ID, ap.PROJETO_ID, ap.PLENA, n.ORDEM
		FROM ${FIN()}.alcada_aprovador ap JOIN ${FIN()}.alcada_nivel n ON n.ID = ap.NIVEL_ID
		WHERE ap.ATIVO = 'S' AND ap.VIGENCIA_INI <= CURDATE() AND (ap.VIGENCIA_FIM IS NULL OR ap.VIGENCIA_FIM >= CURDATE())
		  AND (ap.USUARIO_ID = :u OR ap.USUARIO_ID IN (SELECT s.TITULAR_ID FROM ${FIN()}.alcada_substituto s
		       WHERE s.CANCELADO = 'N' AND s.SUBSTITUTO_ID = :u AND s.INICIO <= CURDATE() AND s.FIM >= CURDATE()))`;
}

async function titulosDoAprovador(usuarioId, pagarId = 0, t = null) {
	const u = Number(usuarioId) || 0;
	if (!u) return [];
	const so = (col) => (pagarId ? ` AND ${col} = :p` : '');
	const vinculos = sqlVinculos();
	const linhas = await b.consultar(`SELECT DISTINCT x.id FROM (
			SELECT a.PAGAR_ID AS id FROM ${FIN()}.aprovacao_titulo a
			  JOIN ${FIN()}.ct_pagar p ON p.CODIGO = a.PAGAR_ID
			  JOIN ${FIN()}.aprovacao_etapa e ON e.PAGAR_ID = a.PAGAR_ID AND e.CICLO = a.CICLO
			  JOIN ${FIN()}.alcada_nivel ne ON ne.ID = e.NIVEL_ID
			  JOIN (${vinculos}) v ON (v.NIVEL_ID = e.NIVEL_ID OR (v.PLENA = 'S' AND v.ORDEM >= ne.ORDEM))
			       AND v.FILIAL IN (0, p.FILIAL) AND v.CENTRO_CUSTO_ID IN (0, p.DEPART) AND v.PROJETO_ID IN (0, IFNULL(p.ID_PROJETO, 0))
			 WHERE a.SITUACAO IN ('A', 'P', 'R')${so('a.PAGAR_ID')}
			UNION SELECT r.PAGAR_ID FROM ${FIN()}.aprovacao_trilha r WHERE r.USUARIO_ID = :u${so('r.PAGAR_ID')}
			UNION SELECT pd.PAGAR_ID FROM ${FIN()}.aprovacao_pendencia pd WHERE pd.DESTINATARIO_ID = :u${so('pd.PAGAR_ID')}
			UNION SELECT pd.PAGAR_ID FROM ${FIN()}.aprovacao_pendencia pd JOIN ${FIN()}.ct_pagar c ON c.CODIGO = pd.PAGAR_ID
			 WHERE pd.DESTINATARIO = 'COMPRADOR' AND c.COMPRADOR = :u${so('pd.PAGAR_ID')}
		) x LIMIT 20000`, { u, p: Number(pagarId) || 0 }, t).catch((e) => (semTabela(e) ? [] : Promise.reject(e)));
	return linhas.map((l) => Number(l.id));
}

async function aprovadorDoTitulo(usuarioId, pagarId, t = null) {
	return (await titulosDoAprovador(usuarioId, pagarId, t)).includes(Number(pagarId));
}

module.exports = {
	_internos: { indicePorValor, hashDaLinha },
	ErroAlcada, comMotor, parametros, niveisAtivos, nivelExigido, aprovadoresDoNivel, lerTitulo, lerAprovacao, registrarTrilha, trilha,
	montarCadeia, cadeia, vinculosDoUsuario, vinculoParaEtapa, decidir, desfazer, pendente, responder, destinatarios, pendenciaAberta,
	usuariosFinanceiro, alertar, JANELA_DESFAZER_S, titulosDoAprovador, aprovadorDoTitulo, sqlVinculos, semTabela, decideSozinho, reenviar, sincronizar, bloqueioDoTitulo, herdarAutorizacao, agoraTexto,
	// Cartão corporativo com aprovação pela fatura
	foraPeloCartao, retirarPeloCartao, reavaliarCartao,
};
