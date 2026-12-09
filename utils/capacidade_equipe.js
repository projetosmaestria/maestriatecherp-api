const { QueryTypes } = require('sequelize');
const db = require('../databases/sq_publico');
const bancoEmpresa = require('./banco_empresa');
const parametrosWeb = require('./parametros_web');
const { paraDia, paraData } = require('./cronograma');

/*
 * Capacidade e carga da equipe (gestão de projetos, etapa 4, decisões 9 a 12 da etapa):
 *   capacidade do dia = jornada do colaborador (colaborador_jornada; sem jornada, a jornada padrão do parâmetro
 *   projeto_jornada_padrao, de segunda a sexta) − ausências (colaborador_ausencia) − férias (Controle de férias,
 *   financeiro.folha_ferias) − feriados ativos (Financeiro > Cadastros > Feriados, pedagogico.feriado, os
 *   administrativos, da empresa escolhida na jornada ou de todas as empresas).
 *   carga do dia (etapa 5, decisão 12) = horas que FALTAM das tarefas abertas sem subtarefas (de todos os projetos):
 *   previstas − apontadas (mínimo 0), espalhadas igualmente pelos dias com capacidade de hoje até o prazo; tarefa
 *   atrasada põe o que falta em hoje. O auxiliar recebe as horas alocadas a ele (menos o que já apontou) e o
 *   responsável o restante. Usada na visão Equipe do cronograma e na Carga de trabalho (projeto_carga.js).
 */

const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const PED = () => bancoEmpresa.banco('pedagogico');
const consultar = (sql, replacements = {}) => db.query(sql, { replacements, type: QueryTypes.SELECT });
const DIAS_SEMANA = ['MINUTOS_DOM', 'MINUTOS_SEG', 'MINUTOS_TER', 'MINUTOS_QUA', 'MINUTOS_QUI', 'MINUTOS_SEX', 'MINUTOS_SAB'];
const TIPOS_AUSENCIA = { F: 'Folga', A: 'Atestado', T: 'Treinamento', O: 'Ausência' };
const semTabela = (erro) => erro && (erro.original || erro).errno === 1146;

/** Lê sem derrubar a tela quando a tabela opcional não existe na base (férias, feriados). */
async function opcional(sql, repl) {
	try { return await consultar(sql, repl); } catch (erro) { if (semTabela(erro)) return []; throw erro; }
}

async function jornadaPadrao() {
	const { ASSUNTOS } = require('./parametros_catalogo');
	const v = await parametrosWeb.ler({ projeto_jornada_padrao: ASSUNTOS.projetos.sistema.projeto_jornada_padrao });
	const horas = Number(String(v.projeto_jornada_padrao ?? 8).replace(',', '.'));
	const min = Math.round((Number.isFinite(horas) ? horas : 8) * 60);
	return [0, min, min, min, min, min, 0];
}

/**
 * Capacidade por colaborador e dia: Map colaborador → Map data → { minutos, jornada, motivo }.
 * motivo: texto do feriado, da ausência ou das férias (vazio quando é dia normal ou sem expediente).
 */
async function capacidade(colaboradores, inicio, fim) {
	const ids = [...new Set(colaboradores.map(Number).filter((c) => c > 0))];
	const resultado = new Map();
	if (!ids.length) return resultado;
	const [padrao, jornadas, ausencias, ferias, feriados] = await Promise.all([
		jornadaPadrao(),
		consultar(`SELECT * FROM ${PUB()}.colaborador_jornada WHERE COLABORADOR_ID IN (:ids)`, { ids }),
		consultar(`SELECT COLABORADOR_ID colaborador, DATE_FORMAT(INICIO, '%Y-%m-%d') inicio, DATE_FORMAT(FIM, '%Y-%m-%d') fim, TIPO tipo, MINUTOS_DIA minutos_dia, MOTIVO motivo
			FROM ${PUB()}.colaborador_ausencia WHERE COLABORADOR_ID IN (:ids) AND INICIO <= :fim AND FIM >= :inicio`, { ids, inicio, fim }),
		opcional(`SELECT ID_COLABORADOR colaborador, DATE_FORMAT(DATA_FERIAS_INICIAL, '%Y-%m-%d') inicio, DATE_FORMAT(DATA_FERIAS_FINAL, '%Y-%m-%d') fim
			FROM ${FIN()}.folha_ferias WHERE ID_COLABORADOR IN (:ids) AND DATA_FERIAS_INICIAL > '1900-01-01' AND DATA_FERIAS_FINAL >= DATA_FERIAS_INICIAL
			AND DATA_FERIAS_INICIAL <= :fim AND DATA_FERIAS_FINAL >= :inicio`, { ids, inicio, fim }),
		feriadosDoPeriodo(inicio, fim),
	]);
	const porJornada = new Map(jornadas.map((j) => [Number(j.COLABORADOR_ID), j]));
	const a = paraDia(inicio);
	const b = paraDia(fim);
	for (const c of ids) {
		const j = porJornada.get(c);
		const semana = j ? DIAS_SEMANA.map((k) => Number(j[k]) || 0) : padrao;
		const empresa = j && Number(j.EMPRESA_FERIADOS) > 0 ? Number(j.EMPRESA_FERIADOS) : null;
		const dias = new Map();
		for (let d = a; d <= b; d++) {
			const data = paraData(d);
			const jornada = semana[new Date(d * 86400000).getUTCDay()];
			let minutos = jornada;
			let motivo = '';
			const feriado = feriados.find((f) => f.inicio <= data && f.fim >= data && (!empresa || Number(f.empresa) === empresa));
			const fer = ferias.find((f) => Number(f.colaborador) === c && f.inicio <= data && f.fim >= data);
			const aus = ausencias.filter((x) => Number(x.colaborador) === c && x.inicio <= data && x.fim >= data);
			if (jornada > 0 && feriado) { minutos = 0; motivo = `Feriado: ${feriado.descricao}`; }
			else if (jornada > 0 && fer) { minutos = 0; motivo = 'Férias'; }
			else if (jornada > 0 && aus.length) {
				for (const x of aus) minutos -= x.minutos_dia === null ? jornada : Number(x.minutos_dia);
				minutos = Math.max(0, minutos);
				motivo = aus.map((x) => `${TIPOS_AUSENCIA[x.tipo] || 'Ausência'}${x.motivo ? `: ${x.motivo}` : ''}`).join('; ');
			}
			dias.set(data, { minutos, jornada, motivo });
		}
		resultado.set(c, dias);
	}
	return resultado;
}

/** Feriados ativos (administrativos) que tocam o período: [{ empresa, descricao, inicio, fim }]. */
async function feriadosDoPeriodo(inicio, fim) {
	return opcional(`SELECT LIG_ID_EMPRESA empresa, TRIM(DESCRICAO) descricao, DATE_FORMAT(PERIODO_INICIAL, '%Y-%m-%d') inicio,
			DATE_FORMAT(GREATEST(PERIODO_FINAL, PERIODO_INICIAL), '%Y-%m-%d') fim
		FROM ${PED()}.feriado WHERE SITUACAO = 'True' AND TIPO_ADMINISTRATIVO = 'True' AND PERIODO_INICIAL > '1900-01-01'
		AND PERIODO_INICIAL <= :fim AND GREATEST(PERIODO_FINAL, PERIODO_INICIAL) >= :inicio ORDER BY PERIODO_INICIAL`, { inicio, fim });
}

/** Hoje no fuso de São Paulo ('AAAA-MM-DD'). */
const hojeSP = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 10);

/**
 * Espalha as horas que faltam de cada tarefa (decisão 12 da etapa 5), sem banco, para ser testada à parte
 * (test/utils/capacidade_equipe.test.js).
 *   tarefas:     [{ id, projeto_id, responsavel_id, horas, inicio, fim }] (abertas, sem subtarefas, com prazo)
 *   auxiliares:  [{ tarefa, colaborador, horas }] horas alocadas a cada auxiliar
 *   apontadas:   [{ tarefa, colaborador, minutos }] minutos já apontados (sem os rejeitados)
 *   cap:         Map colaborador → Map data → { minutos } (de capacidade(), cobrindo de hoje ao maior prazo)
 *   ids:         colaboradores que interessam; hoje, inicio, fim: 'AAAA-MM-DD'
 * Regras: faltam da tarefa = previstas − apontadas (mínimo 0). O auxiliar fica com as horas alocadas a ele menos o
 * que ele já apontou; o responsável, com o resto do que falta. As horas vão para os dias com capacidade de hoje (ou do
 * início, se for depois) até o prazo; sem dia com capacidade na janela, para todos os dias dela. Tarefa atrasada
 * (prazo antes de hoje) põe tudo o que falta em hoje e vem marcada. Antes de hoje não há carga.
 * Devolve { dias: Map colaborador → Map data → { minutos, tarefas: [{ id, projeto_id, minutos, atrasada }] },
 *           partes: [{ tarefa, projeto_id, colaborador, papel: 'R'|'A', faltam, atrasada, prazo }] (faltam em minutos) }.
 */
function distribuir({ tarefas, auxiliares = [], apontadas = [], cap = new Map(), ids, hoje, inicio, fim }) {
	const quem = new Set((ids || []).map(Number));
	const dias = new Map([...quem].map((c) => [c, new Map()]));
	const partes = [];
	const hj = paraDia(hoje);
	const a = paraDia(inicio);
	const b = paraDia(fim);
	for (const t of tarefas) {
		const id = Number(t.id);
		const prazo = paraDia(t.fim);
		if (prazo === null) continue;
		const aux = auxiliares.filter((x) => Number(x.tarefa) === id);
		const apont = apontadas.filter((x) => Number(x.tarefa) === id);
		const apontadoPor = (c) => apont.filter((x) => Number(x.colaborador) === c).reduce((s, x) => s + (Number(x.minutos) || 0), 0);
		const totalApontado = apont.reduce((s, x) => s + (Number(x.minutos) || 0), 0);
		const faltamTarefa = Math.max(0, Math.round((Number(t.horas) || 0) * 60) - totalApontado);
		if (!faltamTarefa) continue;
		const lista = [];
		let resto = faltamTarefa;
		for (const x of aux) {
			const c = Number(x.colaborador);
			const m = Math.min(resto, Math.max(0, Math.round((Number(x.horas) || 0) * 60) - apontadoPor(c)));
			if (m > 0) { lista.push({ colaborador: c, papel: 'A', minutos: m }); resto -= m; }
		}
		if (Number(t.responsavel_id) > 0 && resto > 0) lista.push({ colaborador: Number(t.responsavel_id), papel: 'R', minutos: resto });
		const atrasada = prazo < hj;
		for (const p of lista) {
			if (!quem.has(p.colaborador)) continue;
			partes.push({ tarefa: id, projeto_id: Number(t.projeto_id), colaborador: p.colaborador, papel: p.papel, faltam: p.minutos, atrasada, prazo: t.fim });
			let janela;
			if (atrasada) janela = [hj];
			else {
				const de = Math.max(hj, paraDia(t.inicio) ?? hj);
				const todos = [];
				for (let d = Math.min(de, prazo); d <= prazo; d++) todos.push(d);
				const capDias = cap.get(p.colaborador) || new Map();
				janela = todos.filter((d) => (capDias.get(paraData(d)) || {}).minutos > 0);
				if (!janela.length) janela = todos;
			}
			const porDia = p.minutos / janela.length;
			for (const d of janela) {
				if (d < a || d > b) continue;
				const data = paraData(d);
				const dia = dias.get(p.colaborador).get(data) || { minutos: 0, tarefas: [] };
				dia.minutos += porDia;
				dia.tarefas.push({ id, projeto_id: Number(t.projeto_id), minutos: porDia, atrasada }); // sem arredondar: quem soma arredonda
				dias.get(p.colaborador).set(data, dia);
			}
		}
	}
	for (const m of dias.values()) for (const d of m.values()) d.minutos = Math.round(d.minutos);
	return { dias, partes };
}

/**
 * Condição dos projetos que contam na carga (sobre a coluna do código do projeto): fora os inativos e os modelos de
 * projeto (MODELO = 'S', etapa 5; na base sem a coluna, só os inativos).
 */
async function condicaoProjetosDaCarga(coluna) {
	const { semModelosEm } = require('../controllers/geral/projeto_filtros');
	const modelos = await semModelosEm(coluna);
	return `${coluna} NOT IN (SELECT pi.ID_PROJETO FROM ${PUB()}.projeto pi WHERE pi.ATIVO = 'N')${modelos ? ` AND ${modelos}` : ''}`;
}

/**
 * Carga planejada (horas que faltam) por colaborador e dia, de todos os projetos — ver distribuir().
 * opcoes.projetos: só as tarefas desses projetos (padrão: todos). opcoes.hoje: para testes.
 * Devolve { dias, partes } (cargaDetalhada) ou só o Map dos dias (carga).
 */
async function cargaDetalhada(colaboradores, inicio, fim, opcoes = {}) {
	const ids = [...new Set(colaboradores.map(Number).filter((c) => c > 0))];
	const hoje = opcoes.hoje || hojeSP();
	const vazio = { dias: new Map(ids.map((c) => [c, new Map()])), partes: [] };
	if (!ids.length || fim < hoje) return vazio;
	const tarefas = await consultar(`SELECT t.ID id, t.PROJETO_ID projeto_id, t.RESPONSAVEL_ID responsavel_id, t.HORAS_PREVISTAS horas,
			DATE_FORMAT(t.INICIO_PREVISTO, '%Y-%m-%d') inicio, DATE_FORMAT(t.FIM_PREVISTO, '%Y-%m-%d') fim
		FROM ${PUB()}.projeto_tarefa t
		WHERE t.TIPO = 'T' AND t.SITUACAO IN ('A','E','I','R') AND t.HORAS_PREVISTAS > 0 AND t.FIM_PREVISTO IS NOT NULL
		  AND COALESCE(t.INICIO_PREVISTO, t.FIM_PREVISTO) <= :fim AND (t.FIM_PREVISTO >= :inicio OR t.FIM_PREVISTO < :hoje)
		  AND NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa f WHERE f.PAI_ID = t.ID)
		  AND ${await condicaoProjetosDaCarga('t.PROJETO_ID')}
		  ${opcoes.projetos ? 'AND t.PROJETO_ID IN (:projetos)' : ''}
		  AND (t.RESPONSAVEL_ID IN (:ids) OR EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa_pessoa p WHERE p.TAREFA_ID = t.ID AND p.PAPEL = 'A' AND p.COLABORADOR_ID IN (:ids)))`,
	{ ids, inicio, fim, hoje, projetos: opcoes.projetos && opcoes.projetos.length ? opcoes.projetos : [0] });
	if (!tarefas.length) return vazio;
	const lista = tarefas.map((t) => t.id);
	const [auxiliares, apontadas] = await Promise.all([
		consultar(`SELECT TAREFA_ID tarefa, COLABORADOR_ID colaborador, HORAS_ALOCADAS horas FROM ${PUB()}.projeto_tarefa_pessoa
			WHERE PAPEL = 'A' AND TAREFA_ID IN (:lista)`, { lista }),
		consultar(`SELECT TAREFA_ID tarefa, COLABORADOR_ID colaborador, SUM(MINUTOS) minutos FROM ${PUB()}.projeto_apontamento
			WHERE SITUACAO <> 'R' AND TAREFA_ID IN (:lista) GROUP BY TAREFA_ID, COLABORADOR_ID`, { lista }),
	]);
	const maior = tarefas.reduce((m, t) => (t.fim > m ? t.fim : m), fim);
	const cap = await capacidade(ids, hoje < inicio ? hoje : inicio, maior);
	return distribuir({ tarefas, auxiliares, apontadas, cap, ids, hoje, inicio, fim });
}

/** Carga (horas que faltam) por colaborador e dia: Map colaborador → Map data → { minutos, tarefas }. */
async function carga(colaboradores, inicio, fim, opcoes = {}) {
	return (await cargaDetalhada(colaboradores, inicio, fim, opcoes)).dias;
}

module.exports = { capacidade, carga, cargaDetalhada, distribuir, condicaoProjetosDaCarga, hojeSP, feriadosDoPeriodo, jornadaPadrao, TIPOS_AUSENCIA, DIAS_SEMANA };
