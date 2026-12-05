const b = require('../baixa/banco');
const filtros = require('../../../controllers/financeiro/conciliacao_bancaria_filtros');
const { compilar } = require('../../../utils/filtro_avancado');

/*
 * Consultas das duas abas da Conciliação bancária, sempre por conta (uma das contas permitidas) e período.
 *   extrato()      linhas do extrato com a sugestão (e o que ela aponta) ou o vínculo, contagens por situação e saldos
 *   lancamentos()  lançamentos da conta (mv_conta) com título, plano e situação da conciliação
 * Filtro avançado (`avancado`, JSON) pelo catálogo de conciliacao_bancaria_filtros.js; `somente_total` só conta.
 */

const SITUACOES_EXTRATO = {
	pendentes: "IFNULL(l.CONCILIADO, 'N') <> 'S' AND IFNULL(l.IGNORADA, 'N') <> 'S'",
	sugeridas: "IFNULL(l.CONCILIADO, 'N') <> 'S' AND IFNULL(l.IGNORADA, 'N') <> 'S' AND l.SUGESTAO_NIVEL = 'S'",
	revisar: "IFNULL(l.CONCILIADO, 'N') <> 'S' AND IFNULL(l.IGNORADA, 'N') <> 'S' AND l.SUGESTAO_NIVEL = 'V'",
	sem_par: "IFNULL(l.CONCILIADO, 'N') <> 'S' AND IFNULL(l.IGNORADA, 'N') <> 'S' AND l.SUGESTAO_TIPO IS NULL",
	conciliadas: "IFNULL(l.CONCILIADO, 'N') = 'S'",
	ignoradas: "IFNULL(l.CONCILIADO, 'N') <> 'S' AND IFNULL(l.IGNORADA, 'N') = 'S'",
	todas: '1 = 1',
};
const ORDEM_EXTRATO = { data: 'l.DATA', valor: 'ABS(l.VALOR)', descricao: 'l.DESCRICAO', documento: 'l.NUMERO_DOCUMENTO' };

const dataOk = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');

/** Valor digitado na busca (1.250,00 / 1250.5) -> número, ou null. */
function valorDaBusca(texto) {
	const t = String(texto || '').trim();
	if (!/^-?[\d.,]+$/.test(t) || !/\d/.test(t)) return null;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? Math.abs(n) : null;
}

function ordemDe(ordem, mapa, padrao) {
	try {
		const o = (typeof ordem === 'string' ? JSON.parse(ordem || '[]') : ordem || [])[0] || {};
		const campo = mapa[o.campo];
		if (campo) return `${campo} ${String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}`;
	} catch (e) { /* ordem inválida: padrão */ }
	return padrao;
}

function compilarAvancado(avancado, campos) {
	if (!avancado) return { sql: '', repl: {} };
	const c = compilar(avancado, campos);
	return { sql: c.sql ? ` AND (${c.sql})` : '', repl: c.repl || {} };
}

/** Extrato da conta no período. q: { situacao, data_inicial, data_final, texto, avancado, offset, limit, ordem, somente_total } */
async function extrato(conta, q) {
	const ini = dataOk(q.data_inicial) || '1900-01-02';
	const fim = dataOk(q.data_final) || '2999-12-31';
	const repl = { conta: conta.codigo, ini, fim };
	let where = `(l.CT_MOVTO_ID = :conta OR (l.CT_MOVTO_ID IS NULL AND tb.CT_MOVTO_ID = :conta)) AND l.DATA BETWEEN :ini AND :fim`;
	if (Number(q.linha) > 0) { where += ' AND l.CODIGO = :linha'; repl.linha = Number(q.linha); }
	const texto = String(q.texto || '').trim();
	if (texto) {
		const valor = valorDaBusca(texto);
		repl.texto = `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		repl.digitos = texto.replace(/\D/g, '');
		where += ` AND (CONVERT(l.DESCRICAO USING utf8) LIKE :texto OR l.NUMERO_DOCUMENTO LIKE :texto OR l.SUGESTAO_MOTIVO LIKE :texto
			${repl.digitos.length >= 5 ? "OR REPLACE(REPLACE(REPLACE(IFNULL(l.CNPJ_CPF, ''), '.', ''), '-', ''), '/', '') LIKE CONCAT('%', :digitos, '%')" : ''}
			${valor !== null ? 'OR ABS(ABS(l.VALOR) - :valor) < 0.005' : ''})`;
		if (valor !== null) repl.valor = valor;
	}
	const av = compilarAvancado(q.avancado, filtros.camposExtrato());
	Object.assign(repl, av.repl);
	where += av.sql;
	const base = `FROM ${b.PUB()}.cad_extratobanco_linhas l LEFT JOIN ${b.PUB()}.cad_extratobanco_tabela tb ON tb.CODIGO = l.CAD_EXTRATOBANCO_ID WHERE ${where}`;
	const situacao = SITUACOES_EXTRATO[q.situacao] ? q.situacao : 'pendentes';

	const [cont] = await b.consultar(`SELECT ${Object.entries(SITUACOES_EXTRATO).map(([k, s]) => `SUM(CASE WHEN ${s} THEN 1 ELSE 0 END) AS ${k}`).join(', ')},
		SUM(CASE WHEN ${SITUACOES_EXTRATO[situacao]} AND l.TIPO = 'C' THEN ABS(l.VALOR) ELSE 0 END) AS entradas,
		SUM(CASE WHEN ${SITUACOES_EXTRATO[situacao]} AND l.TIPO = 'D' THEN ABS(l.VALOR) ELSE 0 END) AS saidas ${base}`, repl);
	const contagens = Object.fromEntries(Object.keys(SITUACOES_EXTRATO).map((k) => [k, Number(cont && cont[k]) || 0]));
	const total = contagens[situacao];
	if (String(q.somente_total) === '1') return { total, contagens };

	const limite = Number(q.limit) === -1 ? 100000 : Math.min(Math.max(Number(q.limit) || 50, 1), 1000);
	const linhas = await b.consultar(`SELECT l.CODIGO AS codigo, DATE_FORMAT(l.DATA, '%Y-%m-%d') AS data, l.TIPO AS tipo, ABS(l.VALOR) AS valor,
		CONVERT(l.DESCRICAO USING utf8) AS descricao, l.NUMERO_DOCUMENTO AS documento, l.CNPJ_CPF AS cnpj_cpf, IFNULL(l.ORIGEM_EXTRATO, 'O') AS origem,
		IFNULL(l.CONCILIADO, 'N') AS conciliado, IFNULL(l.IGNORADA, 'N') AS ignorada, l.IGNORADA_MOTIVO AS ignorada_motivo, l.MV_CONTA_ID AS mv, IFNULL(l.PAGAR_ID, 0) AS pagar_id,
		l.SUGESTAO_TIPO AS sug_tipo, l.SUGESTAO_ID AS sug_id, l.SUGESTAO_PAGAR_RECEB AS sug_pr, l.SUGESTAO_NIVEL AS sug_nivel, l.SUGESTAO_DIFERENCA AS sug_diferenca,
		l.SUGESTAO_MOTIVO AS sug_motivo, l.SUGESTAO_MANUAL AS sug_manual, l.CONCILIACAO_ACAO AS acao, DATE_FORMAT(l.CONCILIACAO_EM, '%Y-%m-%d %H:%i') AS conciliada_em,
		l.CHAVE_BANCO AS chave, l.ID_REGISTRO AS fitid, IFNULL(l.SITUACAO_BANCO, '') AS situacao_banco
		${base} AND ${SITUACOES_EXTRATO[situacao]}
		ORDER BY ${ordemDe(q.ordem, ORDEM_EXTRATO, 'l.DATA ASC')}, l.CODIGO ASC LIMIT :offset, :limite`, { ...repl, offset: Math.max(Number(q.offset) || 0, 0), limite });
	await completar(linhas);
	return {
		total, contagens, data: linhas,
		totais: { entradas: b.r2(cont && cont.entradas), saidas: b.r2(cont && cont.saidas) },
		saldos: await saldos(conta, fim),
	};
}

/** Acrescenta a cada linha o que a sugestão aponta (título, lançamento ou regra) e, nas conciliadas, o vínculo. */
async function completar(linhas) {
	if (!linhas.length) return;
	const ids = (filtro, campo = 'sug_id') => [...new Set(linhas.filter(filtro).map((l) => Number(l[campo])).filter((n) => n > 0))];
	const mvsConc = [...new Set(linhas.flatMap((l) => String(l.mv || '').split(/[;,\s]+/).map(Number)).filter((n) => n > 0))];
	const idsR = ids((l) => l.sug_tipo === 'T' && l.sug_pr === 'R');
	const idsP = ids((l) => l.sug_tipo === 'T' && l.sug_pr === 'P');
	const idsL = [...new Set([...ids((l) => l.sug_tipo === 'L'), ...mvsConc])];
	const idsRg = ids((l) => l.sug_tipo === 'R');
	const [rec, pag, mvs, regras, vinc] = await Promise.all([
		idsR.length ? b.consultar(`SELECT r.CODIGO AS codigo, TRIM(r.DOCUMENTO) AS documento, c.NOME AS pessoa, r.FILIAL AS filial,
			(r.VALOR - IFNULL(r.DESCONTO, 0) + IFNULL(r.JUROS, 0) + IFNULL(r.VALOR_MULTA, 0) + IFNULL(r.ACRESCIMO, 0)) AS valor, DATE_FORMAT(r.VENCIMENTO, '%Y-%m-%d') AS vencimento,
			IF(IFNULL(r.VALOR_PAGO, 0) > 0, 'S', 'N') AS baixado
			FROM ${b.FIN()}.ct_receb r LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = r.CLIENTE WHERE r.CODIGO IN (:ids)`, { ids: idsR }) : [],
		idsP.length ? b.consultar(`SELECT p.CODIGO AS codigo, TRIM(p.DOCUMENTO) AS documento, COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL) AS pessoa, p.FILIAL AS filial,
			(p.VALOR - IFNULL(p.DESCONTO, 0) + IFNULL(p.JUROS, 0) + IFNULL(p.VALOR_MULTA, 0)) AS valor, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento,
			IF(IFNULL(p.VALOR_PAGO, 0) > 0, 'S', 'N') AS baixado
			FROM ${b.FIN()}.ct_pagar p LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR WHERE p.CODIGO IN (:ids)`, { ids: idsP }) : [],
		idsL.length ? b.consultar(`SELECT CODIGO AS id, CONTA AS conta, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data, CREDITO_DEBITO AS tipo, VALOR AS valor,
			CONVERT(HISTORICO USING utf8) AS historico, CONCILIADO AS conciliado, DATE_FORMAT(DATA_CONCILIACAO, '%Y-%m-%d') AS data_conciliacao
			FROM ${b.FIN()}.mv_conta WHERE CODIGO IN (:ids)`, { ids: idsL }) : [],
		idsRg.length ? b.consultar(`SELECT x.CODIGO AS codigo, CONVERT(x.DESCRICAO USING utf8) AS descricao, x.GERA_CONTAS_A_PAGAR AS gera_pagar, tp.TIPO_TEXTO AS tipo_texto,
			x.CENTRO_CUSTO AS plano, (SELECT pf.NOME FROM ${b.PRI()}.plano_financeiro pf WHERE pf.CODIGO = x.CENTRO_CUSTO) AS plano_nome
			FROM ${b.PUB()}.cad_extratobanco_texto x LEFT JOIN ${b.PUB()}.cad_extratobanco_tipo tp ON tp.CODIGO = x.TIPO_TEXTO_ID WHERE x.CODIGO IN (:ids)`, { ids: idsRg }) : [],
		mvsConc.length ? b.consultar(`SELECT x.MVTO_CONTA AS mv, x.PAGAR_RECEB AS tipo, x.CT_PAGAR_RECEB AS codigo,
			CASE x.PAGAR_RECEB WHEN 'R' THEN (SELECT TRIM(r.DOCUMENTO) FROM ${b.FIN()}.ct_receb r WHERE r.CODIGO = x.CT_PAGAR_RECEB) ELSE (SELECT TRIM(p.DOCUMENTO) FROM ${b.FIN()}.ct_pagar p WHERE p.CODIGO = x.CT_PAGAR_RECEB) END AS documento
			FROM ${b.FIN()}.contas_mvtos x WHERE x.MVTO_CONTA IN (:ids)`, { ids: mvsConc }) : [],
	]);
	const mapa = (lista, k = 'codigo') => new Map(lista.map((x) => [Number(x[k]), x]));
	const mR = mapa(rec); const mP = mapa(pag); const mL = mapa(mvs, 'id'); const mRg = mapa(regras);
	for (const l of linhas) {
		l.valor = b.r2(l.valor);
		l.situacao = l.conciliado === 'S' ? 'conciliada' : l.ignorada === 'S' ? 'ignorada' : l.sug_nivel === 'S' ? 'sugerida' : l.sug_nivel === 'V' ? 'revisar' : 'sem_par';
		// "tipo" depois do que a sugestão aponta: o lançamento também tem um campo tipo (C/D)
		if (l.sug_tipo === 'T') l.sugestao = { ...((l.sug_pr === 'R' ? mR : mP).get(Number(l.sug_id)) || { codigo: l.sug_id }), tipo: 'T', pagar_receb: l.sug_pr };
		else if (l.sug_tipo === 'L') { const mv = mL.get(Number(l.sug_id)) || { id: l.sug_id }; l.sugestao = { ...mv, tipo_lancamento: mv.tipo, tipo: 'L' }; }
		else if (l.sug_tipo === 'R') l.sugestao = { ...(mRg.get(Number(l.sug_id)) || { codigo: l.sug_id }), tipo: 'R' };
		else l.sugestao = null;
		// Sem par, com aviso (ex.: "Provavelmente já baixado: título ...")
		l.aviso = !l.sugestao && l.conciliado !== 'S' && l.sug_motivo ? l.sug_motivo : null;
		if (l.sugestao) Object.assign(l.sugestao, { nivel: l.sug_nivel, diferenca: l.sug_diferenca === null ? 0 : b.r2(l.sug_diferenca), motivo: l.sug_motivo, manual: l.sug_manual === 'S' });
		if (l.conciliado === 'S') {
			const ids = String(l.mv || '').split(/[;,\s]+/).map(Number).filter((n) => n > 0);
			l.vinculo = { lancamentos: ids.map((i) => mL.get(i) || { id: i }), titulos: vinc.filter((v) => ids.includes(Number(v.mv))).map((v) => ({ tipo: v.tipo, codigo: v.codigo, documento: v.documento })), acao: l.acao };
		}
		['sug_tipo', 'sug_id', 'sug_pr', 'sug_nivel', 'sug_diferenca', 'sug_motivo', 'sug_manual'].forEach((k) => delete l[k]);
	}
}

/**
 * Saldos da barra da tela: saldo informado pelo banco (último extrato com saldo até o fim do período), saldo conciliado no
 * SAX na mesma data (somado dos lançamentos conciliados, não o SALDO_CONCILIADO gravado) e a diferença. Mostra também
 * se o SALDO_CONCILIADO gravado na conta diverge da soma (contas já divergentes: recálculo à parte).
 */
async function saldos(conta, fim) {
	const [banco] = await b.consultar(`SELECT SALDO_BANCO AS valor, DATE_FORMAT(DATA_SALDO, '%Y-%m-%d') AS data FROM ${b.PUB()}.cad_extratobanco_tabela
		WHERE CT_MOVTO_ID = :conta AND SALDO_BANCO IS NOT NULL AND DATA_SALDO <= :fim ORDER BY DATA_SALDO DESC, CODIGO DESC LIMIT 1`, { conta: conta.codigo, fim });
	const ref = banco ? banco.data : (fim > '2999' ? b.agora().data : fim);
	const [soma] = await b.consultar(`SELECT
		IFNULL(SUM(CASE WHEN CONCILIADO = 'S' AND DATA_CONCILIACAO > '1900-01-01' AND DATA_CONCILIACAO <= :ref THEN IF(CREDITO_DEBITO = 'C', VALOR, -VALOR) END), 0) AS ate_ref,
		IFNULL(SUM(CASE WHEN CONCILIADO = 'S' AND DATA_CONCILIACAO > '1900-01-01' THEN IF(CREDITO_DEBITO = 'C', VALOR, -VALOR) END), 0) AS total
		FROM ${b.FIN()}.mv_conta WHERE CONTA = :conta`, { conta: conta.codigo, ref });
	const [gravado] = await b.consultar(`SELECT SALDO_CONCILIADO AS v FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :conta`, { conta: conta.codigo });
	const conciliado = b.r2(soma && soma.ate_ref);
	return {
		banco: banco ? b.r2(banco.valor) : null, data_banco: banco ? banco.data : null, data_referencia: ref,
		conciliado_sax: conciliado, diferenca: banco ? b.r2(b.r2(banco.valor) - conciliado) : null,
		saldo_conciliado_gravado: b.r2(gravado && gravado.v), divergencia_gravado: b.r2(b.r2(gravado && gravado.v) - b.r2(soma && soma.total)),
	};
}

const SITUACOES_LANC = {
	pendentes: `NOT ${filtros.CONCILIADO}`,
	conciliados: filtros.CONCILIADO,
	todos: '1 = 1',
};
const ORDEM_LANC = { codigo: 'MC.CODIGO', data_mvto: 'MC.DATA_MVTO', historico: 'MC.HISTORICO', valor: 'MC.VALOR', data_conciliacao: 'MC.DATA_CONCILIACAO' };

/** Lançamentos da conta. q: { situacao, data_inicial, data_final, texto, tipo (C|D), avancado, offset, limit, ordem, somente_total } */
async function lancamentos(conta, q) {
	const situacao = SITUACOES_LANC[q.situacao] ? q.situacao : 'pendentes';
	const repl = { conta: conta.codigo };
	let where = `MC.CONTA = :conta AND ${SITUACOES_LANC[situacao]}`;
	// Conciliados: período pela data da conciliação; os demais, pela data do lançamento (como antes)
	const campoData = situacao === 'conciliados' ? 'MC.DATA_CONCILIACAO' : 'MC.DATA_MVTO';
	if (dataOk(q.data_inicial)) { where += ` AND ${campoData} >= :ini`; repl.ini = q.data_inicial; }
	if (dataOk(q.data_final)) { where += ` AND ${campoData} <= :fim`; repl.fim = q.data_final; }
	if (q.tipo === 'C' || q.tipo === 'D') { where += ' AND MC.CREDITO_DEBITO = :tipo'; repl.tipo = q.tipo; }
	// Um lançamento só (prévia do registro)
	if (Number(q.lancamento) > 0) { where += ' AND MC.CODIGO = :lancamento'; repl.lancamento = Number(q.lancamento); }
	const texto = String(q.texto || '').trim();
	if (texto) {
		const valor = valorDaBusca(texto);
		repl.texto = `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		where += ` AND (CONVERT(MC.HISTORICO USING utf8) LIKE :texto OR CAST(MC.CODIGO AS CHAR) = :codigoTexto OR ${filtros.DOCUMENTO()} LIKE :texto OR ${filtros.PESSOA()} LIKE :texto
			${valor !== null ? 'OR ABS(MC.VALOR - :valor) < 0.005' : ''})`;
		repl.codigoTexto = texto;
		if (valor !== null) repl.valor = valor;
	}
	const av = compilarAvancado(q.avancado, filtros.camposLancamentos());
	Object.assign(repl, av.repl);
	where += av.sql;
	const base = `FROM ${b.FIN()}.mv_conta MC WHERE ${where}`;
	const [cont] = await b.consultar(`SELECT COUNT(*) AS total, IFNULL(SUM(IF(MC.CREDITO_DEBITO = 'C', MC.VALOR, 0)), 0) AS entradas, IFNULL(SUM(IF(MC.CREDITO_DEBITO = 'D', MC.VALOR, 0)), 0) AS saidas ${base}`, repl);
	const total = Number(cont && cont.total) || 0;
	if (String(q.somente_total) === '1') return { total };
	const limite = Number(q.limit) === -1 ? 100000 : Math.min(Math.max(Number(q.limit) || 50, 1), 1000);
	const data = await b.consultar(`SELECT MC.CODIGO AS codigo, DATE_FORMAT(MC.DATA_MVTO, '%Y-%m-%d') AS data_mvto, MC.CREDITO_DEBITO AS tipo, MC.VALOR AS valor,
		IF(MC.CREDITO_DEBITO = 'C', MC.VALOR, 0) AS entrada, IF(MC.CREDITO_DEBITO = 'D', MC.VALOR, 0) AS saida,
		CONVERT(MC.HISTORICO USING utf8) AS historico, MC.CENTRO_CUSTO AS plano, (SELECT pf.NOME FROM ${b.PRI()}.plano_financeiro pf WHERE pf.CODIGO = MC.CENTRO_CUSTO) AS plano_nome,
		IFNULL(MC.LIG_ID_CENTROCUSTO, 0) AS centro, (SELECT cc.NOME FROM ${b.PRI()}.centro_custo cc WHERE cc.CODIGO = MC.LIG_ID_CENTROCUSTO) AS centro_nome,
		IF(${filtros.CONCILIADO}, 'S', 'N') AS conciliado, IF(${filtros.CONCILIADO}, DATE_FORMAT(MC.DATA_CONCILIACAO, '%Y-%m-%d'), NULL) AS data_conciliacao,
		IFNULL(MC.LANCAMENTO_DIRETO, 'N') AS lancamento_direto, IFNULL(${filtros.PR()}, 'D') AS origem, ${filtros.TIT()} AS titulo, ${filtros.DOCUMENTO()} AS documento, ${filtros.PESSOA()} AS pessoa,
		(SELECT COUNT(*) FROM ${b.FIN()}.contas_mvtos x WHERE x.MVTO_CONTA = MC.CODIGO) AS qtd_titulos
		${base} ORDER BY ${ordemDe(q.ordem, ORDEM_LANC, 'MC.DATA_MVTO ASC')}, MC.CODIGO ASC LIMIT :offset, :limite`, { ...repl, offset: Math.max(Number(q.offset) || 0, 0), limite });
	data.forEach((x) => { x.valor = b.r2(x.valor); x.entrada = b.r2(x.entrada); x.saida = b.r2(x.saida); x.saldo = null; });
	const resposta = { total, data, totais: { entradas: b.r2(cont.entradas), saidas: b.r2(cont.saidas) } };
	if (situacao === 'conciliados') Object.assign(resposta, await saldoConciliado(conta, q, data));
	return resposta;
}

/**
 * Situação "Conciliados": saldo da conta como no extrato do banco, como o "Calcular saldo" da conciliação do desktop
 * (MOVCONTAS.pas). Saldo inicial = lançamentos conciliados antes da data inicial; saldo de cada linha = saldo inicial mais os
 * conciliados do período até ela, na ordem da conciliação (data da conciliação e código). É o saldo real da conta: a busca, o
 * tipo e o filtro avançado só escolhem as linhas mostradas, não mudam o saldo.
 */
async function saldoConciliado(conta, q, data) {
	const ini = dataOk(q.data_inicial);
	const fim = dataOk(q.data_final);
	const valor = "IF(MC.CREDITO_DEBITO = 'C', MC.VALOR, -MC.VALOR)";
	let inicial = 0;
	if (ini) {
		const [s] = await b.consultar(`SELECT IFNULL(SUM(${valor}), 0) AS v FROM ${b.FIN()}.mv_conta MC
			WHERE MC.CONTA = :conta AND ${filtros.CONCILIADO} AND MC.DATA_CONCILIACAO < :ini`, { conta: conta.codigo, ini });
		inicial = b.r2(s && s.v);
	}
	const periodo = await b.consultar(`SELECT MC.CODIGO AS codigo, ${valor} AS v FROM ${b.FIN()}.mv_conta MC
		WHERE MC.CONTA = :conta AND ${filtros.CONCILIADO}${ini ? ' AND MC.DATA_CONCILIACAO >= :ini' : ''}${fim ? ' AND MC.DATA_CONCILIACAO <= :fim' : ''}
		ORDER BY MC.DATA_CONCILIACAO ASC, MC.CODIGO ASC`, { conta: conta.codigo, ini, fim });
	const porCodigo = new Map();
	let acumulado = inicial;
	periodo.forEach((p) => { acumulado = b.r2(acumulado + Number(p.v || 0)); porCodigo.set(Number(p.codigo), acumulado); });
	data.forEach((x) => { if (porCodigo.has(Number(x.codigo))) x.saldo = porCodigo.get(Number(x.codigo)); });
	return { saldo_inicial: inicial, saldo_final: acumulado, data_saldo_inicial: ini || null };
}

module.exports = { extrato, lancamentos, saldos, valorDaBusca, SITUACOES_EXTRATO, SITUACOES_LANC };
