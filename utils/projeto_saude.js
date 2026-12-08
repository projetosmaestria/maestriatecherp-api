const { QueryTypes } = require('sequelize');
const db = require('../databases/sq_publico');
const helper = require('./helper.util');
const bancoEmpresa = require('./banco_empresa');

/*
 * Saúde e indicadores de andamento dos projetos (gestão de projetos, etapa 6, decisões 1 a 5, 14 e 15 de
 * docs/projetos/gestao_projetos_decisoes.md). Fonte única usada pelo Painel do projeto (controllers/geral/
 * projeto_analise.js), pelo Resumo dos projetos (portfólio) e pela tela inicial (controllers/geral/projeto_carteira.js).
 *
 * Uma definição só: os componentes de cada projeto saem das MESMAS tabelas derivadas (por projeto, sem N+1) nas três
 * telas; a saúde é o CASE de `expressoes().saude` em SQL (filtro, ordem, contagem) e `classificar()` em JS (motivo em
 * texto), escritos lado a lado com as mesmas regras e os mesmos números já arredondados pelo SQL (percentuais com 1
 * casa, valores com 2, horas comparadas em minutos). test/utils/projeto_saude.test.js cobre as regras.
 *
 *  % físico (decisão 1): tarefas raiz não canceladas, média do % ponderada pelas horas previstas (o % da tarefa-mãe já
 *     vem calculado das subtarefas); sem horas em nenhuma, média simples; sem tarefas, atividades concluídas ÷ total.
 *  % tempo: do início (real ou estimado) até hoje (ou o fim real) ÷ dias até o fim estimado (o mesmo do painel).
 *  % financeiro (decisão 2): custo realizado (pago dos títulos do projeto nas empresas liberadas + mão de obra
 *     apontada não rejeitada) ÷ custo estimado (planejamento ou atividades + mão de obra prevista = horas previstas das
 *     tarefas × custo/hora vigente hoje do responsável). O percentual vale para quem vê o projeto (decisão 14); os
 *     valores em R$ só com a permissão de cada parte (pago 115.01, mão de obra 1046.04) — quem chama decide.
 *  Saúde (decisões 3 a 5), na ordem:
 *     concluido       fim real preenchido
 *     sem_cronograma  sem fim estimado e sem tarefas (não canceladas)
 *     atrasado        fim estimado vencido; marco aberto com prazo vencido; físico mais de 20 p.p. abaixo do tempo
 *     atencao         tarefa aberta vencida; físico de 10 a 20 p.p. abaixo; horas apontadas > previstas;
 *                     custo realizado > estimado
 *     no_prazo        o resto
 *  Nomes de tarefas e marcos nos textos só para quem vê as tarefas do projeto (decisão 14): sem isso, só contagens.
 */

const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql) => db.query(sql, { type: QueryTypes.SELECT });

/** Limites fixos (decisão 5), em pontos percentuais do físico abaixo do tempo. */
const LIMITE_ATENCAO = 10;
const LIMITE_ATRASO = 20;

const SITUACOES = [
	{ valor: 'atrasado', texto: 'Atrasado' },
	{ valor: 'atencao', texto: 'Atenção' },
	{ valor: 'no_prazo', texto: 'No prazo' },
	{ valor: 'sem_cronograma', texto: 'Sem cronograma' },
	{ valor: 'concluido', texto: 'Concluído' },
];
const NOME_SITUACAO = Object.fromEntries(SITUACOES.map((s) => [s.valor, s.texto]));
const ABERTAS = "('A', 'E', 'I', 'R')";

// ------------------------------------------------------------------------------------------------
// Datas e textos
// ------------------------------------------------------------------------------------------------
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const dataTexto = (v) => {
	if (v === null || v === undefined || v === '') return null;
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
	const s = String(v).slice(0, 10);
	return DATA.test(s) && s > '1900-01-01' ? s : null;
};
const paraDia = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / 86400000);
const diaParaData = (d) => new Date(d * 86400000).toISOString().slice(0, 10);
const diasEntre = (de, ate) => paraDia(ate) - paraDia(de);
const dataBr = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
const numero = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const n = (v) => Number(v) || 0;
const pctTexto = (v) => `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const plural = (q, um, varios) => (q === 1 ? um : varios);
const haDias = (d) => `há ${d} ${plural(d, 'dia', 'dias')}`;
const horasTexto = (minutos) => {
	const total = Math.round(n(minutos));
	const h = Math.floor(total / 60);
	const m = total % 60;
	return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
};
/** Literal de data para o SQL ('AAAA-MM-DD' entre aspas), conferido. */
const lit = (d) => { if (!DATA.test(String(d))) throw new Error('Data inválida.'); return `'${d}'`; };
const hojeSp = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

// ------------------------------------------------------------------------------------------------
// SQL: tabelas derivadas por projeto e expressões (apelido "projeto" = publico.projeto)
// ------------------------------------------------------------------------------------------------
const preenchida = (c) => `(${c} IS NOT NULL AND ${c} > '1900-01-01')`;

/**
 * Tabelas derivadas por projeto. opcoes: { hoje: "'AAAA-MM-DD'", codigo (só esse projeto), condPago (condição das
 * empresas liberadas sobre x.FILIAL, começando com " AND ") }.
 *   sdt  tarefas: contagens, físico das raízes, horas previstas e mão de obra prevista das folhas, vencidas, marcos
 *   sda  horas apontadas (sem as rejeitadas): minutos, do mês corrente e custo
 *   sdv  atividades: total e concluídas (físico de quem não usa tarefas)
 *   sdp  pago dos títulos a pagar do projeto (agrupados uma vez)
 *   sdb  última linha de base: número e o maior fim das tarefas na foto
 */
function derivadas({ hoje, codigo = 0, condPago = '' }) {
	const h = hoje;
	const so = (col) => (codigo ? `${col} = ${Number(codigo)}` : `${col} > 0`);
	const FOLHA = `t.TIPO = 'T' AND t.SITUACAO <> 'X' AND NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa f WHERE f.PAI_ID = t.ID)`;
	const RAIZ = "t.PAI_ID IS NULL AND t.SITUACAO <> 'X'";
	const VENC_T = `t.TIPO = 'T' AND t.SITUACAO IN ${ABERTAS} AND t.FIM_PREVISTO IS NOT NULL AND t.FIM_PREVISTO < ${h}`;
	const VENC_M = `t.TIPO = 'M' AND t.SITUACAO NOT IN ('C', 'X') AND t.FIM_PREVISTO IS NOT NULL AND t.FIM_PREVISTO < ${h}`;
	const CUSTO_VIGENTE = `(SELECT ch.CUSTO_HORA FROM ${PUB()}.colaborador_custo_hora ch WHERE ch.COLABORADOR_ID = t.RESPONSAVEL_ID
		AND ch.VIGENCIA_INICIO <= ${h} ORDER BY ch.VIGENCIA_INICIO DESC LIMIT 1)`;
	const mes = `'${String(h).replace(/'/g, '').slice(0, 7)}-01'`;
	return {
		sdt: `SELECT t.PROJETO_ID projeto, SUM(t.SITUACAO <> 'X') tarefas, SUM(${RAIZ}) raizes,
			SUM(IF(${RAIZ}, COALESCE(t.HORAS_PREVISTAS, 0), 0)) raiz_horas,
			SUM(IF(${RAIZ}, COALESCE(t.HORAS_PREVISTAS, 0) * t.PERCENTUAL, 0)) raiz_pond,
			AVG(IF(${RAIZ}, t.PERCENTUAL, NULL)) raiz_media,
			SUM(IF(${FOLHA}, COALESCE(t.HORAS_PREVISTAS, 0), 0)) horas_previstas,
			SUM(IF(${FOLHA}, COALESCE(t.HORAS_PREVISTAS, 0) * COALESCE(${CUSTO_VIGENTE}, 0), 0)) mao_prevista,
			SUM(${VENC_T}) tarefas_vencidas, MIN(IF(${VENC_T}, t.FIM_PREVISTO, NULL)) tarefa_vencida_desde,
			SUM(${VENC_M}) marcos_vencidos, MIN(IF(${VENC_M}, t.FIM_PREVISTO, NULL)) marco_vencido_desde,
			MIN(IF(t.TIPO = 'M' AND t.SITUACAO NOT IN ('C', 'X') AND t.FIM_PREVISTO >= ${h}, t.FIM_PREVISTO, NULL)) proximo_marco,
			MAX(IF(t.SITUACAO <> 'X', t.FIM_PREVISTO, NULL)) fim_tarefas
			FROM ${PUB()}.projeto_tarefa t WHERE ${so('t.PROJETO_ID')} GROUP BY t.PROJETO_ID`,
		sda: `SELECT a.PROJETO_ID projeto, SUM(a.MINUTOS) minutos,
			SUM(IF(a.DATA >= ${mes} AND a.DATA <= ${h}, a.MINUTOS, 0)) minutos_mes,
			SUM(ROUND(a.MINUTOS / 60 * a.CUSTO_HORA, 2)) custo
			FROM ${PUB()}.projeto_apontamento a WHERE ${so('a.PROJETO_ID')} AND a.SITUACAO <> 'R' GROUP BY a.PROJETO_ID`,
		sdv: `SELECT a.LIG_ID_PROJETO projeto, COUNT(*) total, SUM(${preenchida('a.DATA_FIM_REAL')}) concluidas
			FROM ${PUB()}.projeto_atividades a WHERE ${so('a.LIG_ID_PROJETO')} GROUP BY a.LIG_ID_PROJETO`,
		sdp: `SELECT x.ID_PROJETO projeto, SUM(IF(x.VALOR_PAGO > 0, x.VALOR_PAGO, 0)) pago
			FROM ${FIN()}.ct_pagar x WHERE ${so('x.ID_PROJETO')} AND IFNULL(x.AGRUP_DESTINO, 0) = 0${condPago} GROUP BY x.ID_PROJETO`, // baixas-somente-leitura
		sdb: `SELECT b.PROJETO_ID projeto, b.NUMERO numero, MAX(x.FIM_PREVISTO) fim_base
			FROM ${PUB()}.projeto_linha_base b
			JOIN (SELECT PROJETO_ID, MAX(NUMERO) numero FROM ${PUB()}.projeto_linha_base WHERE ${so('PROJETO_ID')} GROUP BY PROJETO_ID) u
				ON u.PROJETO_ID = b.PROJETO_ID AND u.numero = b.NUMERO
			LEFT JOIN ${PUB()}.projeto_linha_base_tarefa x ON x.LINHA_BASE_ID = b.ID
			GROUP BY b.PROJETO_ID, b.NUMERO`,
	};
}

/** LEFT JOINs das derivadas sobre o apelido "projeto" (mesmas opções de derivadas()). */
function juntar(opcoes) {
	const d = derivadas(opcoes);
	return Object.entries(d).map(([apelido, sql]) => ` LEFT JOIN (${sql}) ${apelido} ON ${apelido}.projeto = projeto.ID_PROJETO`).join('');
}

/**
 * Expressões por projeto sobre "projeto" + derivadas (só valem com juntar()), exceto em_acompanhamento (independente).
 * hoje: literal "'AAAA-MM-DD'" (padrão CURDATE()).
 */
function expressoes(hoje = 'CURDATE()') {
	const h = hoje;
	const FIM_REAL = preenchida('projeto.DATA_FIM_REAL');
	const FIM_EST = preenchida('projeto.DATA_FIM_ESTIMADO');
	const INICIO = `IF(${preenchida('projeto.DATA_INICIO_REAL')}, projeto.DATA_INICIO_REAL, IF(${preenchida('projeto.DATA_INICIO_ESTIMADO')}, projeto.DATA_INICIO_ESTIMADO, NULL))`;
	const PREVISTOS = `GREATEST(DATEDIFF(projeto.DATA_FIM_ESTIMADO, ${INICIO}), 0)`;
	const DECORRIDOS = `GREATEST(DATEDIFF(IF(${FIM_REAL}, projeto.DATA_FIM_REAL, ${h}), ${INICIO}), 0)`;
	const tempo = `IF(${INICIO} IS NULL OR NOT ${FIM_EST}, NULL,
		IF(${PREVISTOS} > 0, ROUND(${DECORRIDOS} * 100 / ${PREVISTOS}, 1), IF(${DECORRIDOS} > 0, 100, 0)))`;
	const fisico = `IF(COALESCE(sdt.raizes, 0) > 0, ROUND(IF(sdt.raiz_horas > 0, sdt.raiz_pond / sdt.raiz_horas, sdt.raiz_media), 1),
		IF(COALESCE(sdv.total, 0) > 0, ROUND(sdv.concluidas * 100 / sdv.total, 1), NULL))`;
	const fisicoBase = "IF(COALESCE(sdt.raizes, 0) > 0, 'tarefas', IF(COALESCE(sdv.total, 0) > 0, 'atividades', NULL))";
	const { CUSTO_ESTIMADO_SQL } = require('../controllers/geral/projeto_resumo');
	const custoPlanejado = `COALESCE(${CUSTO_ESTIMADO_SQL()}, 0)`;
	const custoEstimado = `ROUND(${custoPlanejado} + COALESCE(sdt.mao_prevista, 0), 2)`;
	const custoRealizado = `ROUND(COALESCE(sdp.pago, 0) + COALESCE(sda.custo, 0), 2)`;
	const financeiro = `IF(${custoEstimado} > 0, ROUND(${custoRealizado} * 100 / ${custoEstimado}, 1), NULL)`;
	const comparavel = `(${fisico}) IS NOT NULL AND (${tempo}) IS NOT NULL`;
	const FIM_VENCIDO = `(${FIM_EST} AND projeto.DATA_FIM_ESTIMADO < ${h})`;
	const saude = `(CASE
		WHEN ${FIM_REAL} THEN 'concluido'
		WHEN NOT ${FIM_EST} AND COALESCE(sdt.tarefas, 0) = 0 THEN 'sem_cronograma'
		WHEN ${FIM_VENCIDO} OR COALESCE(sdt.marcos_vencidos, 0) > 0
			OR (${comparavel} AND (${fisico}) < (${tempo}) - ${LIMITE_ATRASO}) THEN 'atrasado'
		WHEN COALESCE(sdt.tarefas_vencidas, 0) > 0
			OR (${comparavel} AND (${fisico}) < (${tempo}) - ${LIMITE_ATENCAO})
			OR (COALESCE(sdt.horas_previstas, 0) > 0 AND COALESCE(sda.minutos, 0) * 100 > ROUND(sdt.horas_previstas * 100) * 60)
			OR (${custoEstimado} > 0 AND ${custoRealizado} > ${custoEstimado}) THEN 'atencao'
		ELSE 'no_prazo' END)`;
	const diasAtraso = `GREATEST(IF(${FIM_VENCIDO} AND NOT ${FIM_REAL}, DATEDIFF(${h}, projeto.DATA_FIM_ESTIMADO), 0),
		IF(sdt.marco_vencido_desde IS NOT NULL AND NOT ${FIM_REAL}, DATEDIFF(${h}, sdt.marco_vencido_desde), 0))`;
	return {
		tempo, fisico, fisico_base: fisicoBase, custo_planejado: `ROUND(${custoPlanejado}, 2)`, custo_estimado: custoEstimado,
		custo_realizado: custoRealizado, financeiro, saude,
		saude_ordem: `FIELD(${saude}, ${SITUACOES.map((s) => `'${s.valor}'`).join(', ')})`,
		dias_atraso: diasAtraso,
		horas_mes: 'ROUND(COALESCE(sda.minutos_mes, 0) / 60, 2)',
		tarefas_vencidas: 'COALESCE(sdt.tarefas_vencidas, 0)',
		marcos_vencidos: 'COALESCE(sdt.marcos_vencidos, 0)',
		proximo_marco_data: "DATE_FORMAT(sdt.proximo_marco, '%Y-%m-%d')",
		desvio_base: 'IF(sdb.fim_base IS NULL OR sdt.fim_tarefas IS NULL, NULL, DATEDIFF(sdt.fim_tarefas, sdb.fim_base))',
		em_acompanhamento: emAcompanhamento(h),
	};
}

/**
 * Universo "Em acompanhamento" (decisão 12): ativo e com tarefas (não canceladas) ou fim estimado nos últimos 12 meses
 * (ou adiante). Não depende das derivadas.
 */
function emAcompanhamento(hoje = 'CURDATE()') {
	return `(IF(projeto.ATIVO = 'N', 'N', 'S') = 'S' AND (EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa ea WHERE ea.PROJETO_ID = projeto.ID_PROJETO AND ea.SITUACAO <> 'X')
		OR (${preenchida('projeto.DATA_FIM_ESTIMADO')} AND projeto.DATA_FIM_ESTIMADO >= DATE_SUB(${hoje}, INTERVAL 12 MONTH))))`;
}

/**
 * Colunas dos componentes (prefixo sd_) para classificar() em JS. verTarefas: condição SQL de quem vê as tarefas do
 * projeto (títulos de tarefas e marcos só com ela; senão NULL).
 */
function colunasComponentes(hoje, verTarefas = '1 = 0') {
	const e = expressoes(hoje);
	const titulo = (onde, ordem) => `IF(${verTarefas}, (SELECT tt.TITULO FROM ${PUB()}.projeto_tarefa tt WHERE tt.PROJETO_ID = projeto.ID_PROJETO AND ${onde} ORDER BY ${ordem} LIMIT 1), NULL)`;
	const idDe = (onde, ordem) => `IF(${verTarefas}, (SELECT tt.ID FROM ${PUB()}.projeto_tarefa tt WHERE tt.PROJETO_ID = projeto.ID_PROJETO AND ${onde} ORDER BY ${ordem} LIMIT 1), NULL)`;
	const VENC_T = `tt.TIPO = 'T' AND tt.SITUACAO IN ${ABERTAS} AND tt.FIM_PREVISTO IS NOT NULL AND tt.FIM_PREVISTO < ${hoje}`;
	const VENC_M = `tt.TIPO = 'M' AND tt.SITUACAO NOT IN ('C', 'X') AND tt.FIM_PREVISTO IS NOT NULL AND tt.FIM_PREVISTO < ${hoje}`;
	const PROX = `tt.TIPO = 'M' AND tt.SITUACAO NOT IN ('C', 'X') AND tt.FIM_PREVISTO >= ${hoje}`;
	const data = (c) => `IF(${preenchida(c)}, DATE_FORMAT(${c}, '%Y-%m-%d'), NULL)`;
	return [
		`${data('projeto.DATA_FIM_REAL')} sd_fim_real`, `${data('projeto.DATA_FIM_ESTIMADO')} sd_fim_estimado`,
		'COALESCE(sdt.tarefas, 0) sd_tarefas', 'COALESCE(sdt.tarefas_vencidas, 0) sd_tarefas_vencidas',
		"DATE_FORMAT(sdt.tarefa_vencida_desde, '%Y-%m-%d') sd_tarefa_vencida_desde",
		'COALESCE(sdt.marcos_vencidos, 0) sd_marcos_vencidos', "DATE_FORMAT(sdt.marco_vencido_desde, '%Y-%m-%d') sd_marco_vencido_desde",
		`${e.fisico} sd_fisico`, `${e.fisico_base} sd_fisico_base`, `${e.tempo} sd_tempo`,
		'COALESCE(sdt.horas_previstas, 0) sd_horas_previstas', 'COALESCE(sda.minutos, 0) sd_minutos', 'COALESCE(sda.minutos_mes, 0) sd_minutos_mes',
		`${e.custo_planejado} sd_custo_planejado`, 'ROUND(COALESCE(sdt.mao_prevista, 0), 2) sd_mao_prevista',
		'ROUND(COALESCE(sdp.pago, 0), 2) sd_pago', 'ROUND(COALESCE(sda.custo, 0), 2) sd_mao_realizada',
		`${e.custo_estimado} sd_custo_estimado`, `${e.custo_realizado} sd_custo_realizado`, `${e.financeiro} sd_financeiro`,
		`${e.proximo_marco_data} sd_proximo_marco_data`, `${e.desvio_base} sd_desvio_base`, 'sdb.numero sd_base_numero',
		`${e.dias_atraso} sd_dias_atraso`, `${e.saude} sd_saude`,
		`${titulo(VENC_T, 'tt.FIM_PREVISTO, tt.ID')} sd_tarefa_vencida_titulo`,
		`${titulo(VENC_M, 'tt.FIM_PREVISTO, tt.ID')} sd_marco_vencido_titulo`,
		`${titulo(PROX, 'tt.FIM_PREVISTO, tt.ID')} sd_proximo_marco_titulo`,
		`${idDe(PROX, 'tt.FIM_PREVISTO, tt.ID')} sd_proximo_marco_id`,
	].join(',\n\t\t');
}

/** Linha com as colunas sd_* → componentes para classificar(). */
function componentes(l, hoje) {
	return {
		hoje,
		fim_real: dataTexto(l.sd_fim_real), fim_estimado: dataTexto(l.sd_fim_estimado),
		tarefas: n(l.sd_tarefas), tarefas_vencidas: n(l.sd_tarefas_vencidas), tarefa_vencida_desde: dataTexto(l.sd_tarefa_vencida_desde),
		tarefa_vencida_titulo: l.sd_tarefa_vencida_titulo || null,
		marcos_vencidos: n(l.sd_marcos_vencidos), marco_vencido_desde: dataTexto(l.sd_marco_vencido_desde),
		marco_vencido_titulo: l.sd_marco_vencido_titulo || null,
		fisico: numero(l.sd_fisico), fisico_base: l.sd_fisico_base || null, tempo: numero(l.sd_tempo),
		horas_previstas: n(l.sd_horas_previstas), minutos: n(l.sd_minutos), minutos_mes: n(l.sd_minutos_mes),
		custo_planejado: n(l.sd_custo_planejado), mao_prevista: n(l.sd_mao_prevista), pago: n(l.sd_pago), mao_realizada: n(l.sd_mao_realizada),
		custo_estimado: n(l.sd_custo_estimado), custo_realizado: n(l.sd_custo_realizado), financeiro: numero(l.sd_financeiro),
		proximo_marco_data: dataTexto(l.sd_proximo_marco_data), proximo_marco_titulo: l.sd_proximo_marco_titulo || null,
		proximo_marco_id: l.sd_proximo_marco_id ? n(l.sd_proximo_marco_id) : null,
		desvio_base: numero(l.sd_desvio_base), base_numero: l.sd_base_numero ? n(l.sd_base_numero) : null,
		dias_atraso: n(l.sd_dias_atraso), saude_sql: l.sd_saude || null,
	};
}

// ------------------------------------------------------------------------------------------------
// Classificação em JS (mesmas regras do CASE de expressoes().saude)
// ------------------------------------------------------------------------------------------------
function textoVencidos(tipo, qtd, desde, titulo, hoje) {
	const marco = tipo === 'marco';
	const d = desde ? diasEntre(desde, hoje) : 0;
	const nome = marco ? 'marco' : 'tarefa';
	const vencido = marco ? 'vencido' : 'vencida';
	const varios = marco ? 'marcos vencidos' : 'tarefas vencidas';
	if (titulo) {
		const resto = qtd > 1 ? ` e mais ${qtd - 1} ${plural(qtd - 1, `${nome} ${vencido}`, varios)}` : '';
		return `${marco ? 'Marco' : 'Tarefa'} "${titulo}" ${vencido} ${haDias(d)}${resto}`;
	}
	if (qtd === 1) return `1 ${nome} ${vencido} ${haDias(d)}`;
	return `${qtd} ${varios} (${marco ? 'o mais antigo' : 'a mais antiga'} ${haDias(d)})`;
}

const decimos = (v) => Math.round(Number(v) * 10);

/**
 * Saúde do projeto a partir dos componentes: { situacao, motivo, motivos }. `motivos` traz todos os sinais (de atraso
 * e de atenção), o principal primeiro.
 */
function classificar(c) {
	const hoje = c.hoje || hojeSp();
	if (c.fim_real) {
		const t = `Concluído em ${dataBr(c.fim_real)}`;
		return { situacao: 'concluido', motivo: t, motivos: [t] };
	}
	if (!c.fim_estimado && !n(c.tarefas)) {
		const t = 'Sem fim estimado e sem tarefas';
		return { situacao: 'sem_cronograma', motivo: t, motivos: [t] };
	}
	const atrasos = [];
	const alertas = [];
	if (c.fim_estimado && c.fim_estimado < hoje) atrasos.push(`Fim estimado vencido ${haDias(diasEntre(c.fim_estimado, hoje))} (${dataBr(c.fim_estimado)})`);
	if (n(c.marcos_vencidos) > 0) atrasos.push(textoVencidos('marco', n(c.marcos_vencidos), c.marco_vencido_desde, c.marco_vencido_titulo, hoje));
	const comparavel = c.fisico !== null && c.fisico !== undefined && c.tempo !== null && c.tempo !== undefined;
	// Em décimos de ponto (os dois já vêm com 1 casa): sem erro de vírgula flutuante na comparação com o SQL
	const abaixo = comparavel ? decimos(c.tempo) - decimos(c.fisico) : null;
	const textoFisico = () => `Avanço físico de ${pctTexto(c.fisico)} com ${pctTexto(c.tempo)} do prazo decorrido (${(abaixo / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} p.p. abaixo)`;
	if (comparavel && abaixo > LIMITE_ATRASO * 10) atrasos.push(textoFisico());
	if (n(c.tarefas_vencidas) > 0) alertas.push(textoVencidos('tarefa', n(c.tarefas_vencidas), c.tarefa_vencida_desde, c.tarefa_vencida_titulo, hoje));
	if (comparavel && abaixo > LIMITE_ATENCAO * 10 && abaixo <= LIMITE_ATRASO * 10) alertas.push(textoFisico());
	if (n(c.horas_previstas) > 0 && n(c.minutos) * 100 > Math.round(n(c.horas_previstas) * 100) * 60) {
		alertas.push(`Horas apontadas (${horasTexto(c.minutos)}) acima das previstas (${horasTexto(Math.round(n(c.horas_previstas) * 60))})`);
	}
	if (n(c.custo_estimado) > 0 && n(c.custo_realizado) > n(c.custo_estimado)) {
		alertas.push(`Custo realizado acima do estimado${c.financeiro !== null && c.financeiro !== undefined ? ` (${pctTexto(c.financeiro)} do estimado)` : ''}`);
	}
	const motivos = [...atrasos, ...alertas];
	if (atrasos.length) return { situacao: 'atrasado', motivo: atrasos[0], motivos };
	if (alertas.length) return { situacao: 'atencao', motivo: alertas[0], motivos };
	const t = comparavel ? `Avanço físico de ${pctTexto(c.fisico)} com ${pctTexto(c.tempo)} do prazo decorrido`
		: c.fim_estimado ? `Dentro do prazo (fim estimado em ${dataBr(c.fim_estimado)})` : 'Sem atrasos nem alertas';
	return { situacao: 'no_prazo', motivo: t, motivos: [t] };
}

// ------------------------------------------------------------------------------------------------
// Burndown (decisão 7)
// ------------------------------------------------------------------------------------------------
const MAX_PONTOS = 400;

/**
 * Pontos do burndown. modo 'horas': total = horas previstas, consumo = horas apontadas por dia; modo 'tarefas': total =
 * tarefas, consumo = tarefas concluídas por dia (FIM_REAL). restante(dia) = total − consumo até o dia (mínimo 0), só
 * até hoje; ideal linear do início (total) ao fim estimado (0). Diário até 400 pontos; acima, por semana (ou mais).
 * Devolve { modo, agrupamento, inicio, fim, hoje, total, pontos: [{ data, restante, ideal }] }.
 */
function montarBurndown({ modo, inicio, fim, hoje, total, consumo = [] }) {
	const tot = Math.round(n(total) * 100) / 100;
	const datas = consumo.map((x) => dataTexto(x.data)).filter(Boolean).sort();
	const ini = dataTexto(inicio) || datas[0] || hoje;
	const fimEst = dataTexto(fim);
	let ate = fimEst && fimEst > hoje ? fimEst : hoje;
	if (ate < ini) ate = fimEst && fimEst > ini ? fimEst : ini;
	const vazio = { modo, agrupamento: 'dia', inicio: ini, fim: fimEst, hoje, total: tot, pontos: [] };
	if (!tot) return vazio;
	const d0 = paraDia(ini);
	const d1 = paraDia(ate);
	const qtdDias = d1 - d0 + 1;
	let passo = 1;
	if (qtdDias > MAX_PONTOS) passo = Math.max(7, Math.ceil(qtdDias / MAX_PONTOS));
	const dias = [];
	for (let d = d0; d <= d1; d += passo) dias.push(d);
	if (dias[dias.length - 1] !== d1) dias.push(d1);
	const dh = paraDia(hoje);
	if (dh > d0 && dh < d1 && !dias.includes(dh)) { dias.push(dh); dias.sort((a, b) => a - b); }
	// Consumo acumulado por dia (o anterior ao início conta no primeiro ponto)
	const porDia = new Map();
	for (const x of consumo) {
		const dt = dataTexto(x.data);
		if (!dt) continue;
		const d = paraDia(dt);
		porDia.set(d, (porDia.get(d) || 0) + n(x.valor));
	}
	const ordenados = [...porDia.entries()].sort((a, b) => a[0] - b[0]);
	const df = fimEst ? paraDia(fimEst) : null;
	let i = 0;
	let acumulado = 0;
	const pontos = dias.map((d) => {
		while (i < ordenados.length && ordenados[i][0] <= d) { acumulado += ordenados[i][1]; i += 1; }
		const restante = d <= dh ? Math.max(Math.round((tot - acumulado) * 100) / 100, 0) : null;
		let ideal = null;
		if (df !== null && df > d0) ideal = Math.round(Math.max(tot * (1 - (d - d0) / (df - d0)), 0) * 100) / 100;
		else if (df !== null) ideal = d >= df ? 0 : tot;
		return { data: diaParaData(d), restante, ideal };
	});
	return { ...vazio, agrupamento: passo === 1 ? 'dia' : passo === 7 ? 'semana' : 'periodo', pontos };
}

// ------------------------------------------------------------------------------------------------
// Acesso e disponibilidade
// ------------------------------------------------------------------------------------------------
/**
 * Condição SQL (sobre projeto.ID_PROJETO) de quem vê as tarefas do projeto (decisão 14 da etapa 6 e 6 da etapa 1):
 * 1045.01 e (1045.07, supervisor ou participante). Sem 1045.01, nunca.
 */
async function condicaoVerTarefas(req, coluna = 'projeto.ID_PROJETO') {
	const T = require('../controllers/geral/projeto_tarefa')._interno;
	if (!(await helper.verificarPermissao(T.PERMISSAO.consultar, req.userId))) return '1 = 0';
	const ac = await T.acesso(req);
	if (ac.todos) return '1 = 1';
	return T.condicaoProjetosVisiveis(coluna).replace(/:eu/g, String(Number(ac.eu) || 0));
}

/**
 * % físico de UM projeto (decisão 1 da etapa 6), a mesma conta do painel, do portfólio e da tela inicial — usado pelo
 * portal do cliente (etapa 7a), que mostra só o percentual. Devolve { fisico (número ou null), base ('tarefas' |
 * 'atividades' | null) }.
 */
async function fisicoDoProjeto(codigo, hoje = hojeSp()) {
	const id = Number(codigo) || 0;
	const d = derivadas({ hoje: lit(hoje), codigo: id });
	const e = expressoes(lit(hoje));
	const [l] = await consultar(`SELECT ${e.fisico} fisico, ${e.fisico_base} base FROM ${PUB()}.projeto projeto
		LEFT JOIN (${d.sdt}) sdt ON sdt.projeto = projeto.ID_PROJETO LEFT JOIN (${d.sdv}) sdv ON sdv.projeto = projeto.ID_PROJETO
		WHERE projeto.ID_PROJETO = ${id}`);
	return { fisico: l ? numero(l.fisico) : null, base: (l && l.base) || null };
}

/** As tabelas das etapas 1 a 4 existem na base (script_projetos_tarefas/horas/gantt)? Cache de 5 min por empresa. */
const cacheTabelas = bancoEmpresa.porEmpresa(() => ({ existe: false, em: 0 }));
async function disponivel() {
	const cache = cacheTabelas();
	if (cache.em && Date.now() - cache.em < 300000) return cache.existe;
	try {
		const linhas = await consultar(`SELECT COUNT(*) qtd FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${String(PUB()).replace(/[^\w]/g, '')}'
			AND TABLE_NAME IN ('projeto_tarefa', 'projeto_apontamento', 'colaborador_custo_hora', 'projeto_linha_base', 'projeto_linha_base_tarefa')`);
		cache.existe = Number(linhas[0] && linhas[0].qtd) === 5;
		cache.em = Date.now();
	} catch (erro) {
		console.error('[Projeto] Falha ao conferir as tabelas da gestão de projetos:', erro && erro.message);
		return false;
	}
	return cache.existe;
}

module.exports = {
	LIMITE_ATENCAO, LIMITE_ATRASO, SITUACOES, NOME_SITUACAO, MAX_PONTOS,
	derivadas, juntar, expressoes, emAcompanhamento, colunasComponentes, componentes, classificar, montarBurndown,
	condicaoVerTarefas, disponivel, fisicoDoProjeto,
	_interno: { dataTexto, diasEntre, paraDia, horasTexto, textoVencidos, lit, hojeSp, esquecerTabelas: () => { cacheTabelas().em = 0; } },
};
