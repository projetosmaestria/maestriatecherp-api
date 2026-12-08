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
 *   carga do dia = horas previstas das tarefas abertas sem subtarefas (de todos os projetos) espalhadas igualmente
 *   pelos dias com capacidade do prazo: o auxiliar recebe as horas alocadas a ele e o responsável o restante.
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

/**
 * Carga planejada por colaborador e dia, de todos os projetos: Map colaborador → Map data → { minutos, tarefas: [{ id, projeto_id, minutos }] }.
 * As horas de cada tarefa são espalhadas pelos dias com capacidade do prazo inteiro (mesmo fora do período pedido),
 * e só os dias do período entram no resultado.
 */
async function carga(colaboradores, inicio, fim) {
	const ids = [...new Set(colaboradores.map(Number).filter((c) => c > 0))];
	const resultado = new Map(ids.map((c) => [c, new Map()]));
	if (!ids.length) return resultado;
	const tarefas = await consultar(`SELECT t.ID id, t.PROJETO_ID projeto_id, t.RESPONSAVEL_ID responsavel_id, t.HORAS_PREVISTAS horas,
			DATE_FORMAT(t.INICIO_PREVISTO, '%Y-%m-%d') inicio, DATE_FORMAT(t.FIM_PREVISTO, '%Y-%m-%d') fim
		FROM ${PUB()}.projeto_tarefa t
		WHERE t.TIPO = 'T' AND t.SITUACAO IN ('A','E','I','R') AND t.HORAS_PREVISTAS > 0 AND t.INICIO_PREVISTO IS NOT NULL AND t.FIM_PREVISTO IS NOT NULL
		  AND t.INICIO_PREVISTO <= :fim AND t.FIM_PREVISTO >= :inicio
		  AND NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa f WHERE f.PAI_ID = t.ID)
		  AND (t.RESPONSAVEL_ID IN (:ids) OR EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa_pessoa p WHERE p.TAREFA_ID = t.ID AND p.PAPEL = 'A' AND p.COLABORADOR_ID IN (:ids)))`,
	{ ids, inicio, fim });
	if (!tarefas.length) return resultado;
	const aux = await consultar(`SELECT TAREFA_ID tarefa, COLABORADOR_ID colaborador, HORAS_ALOCADAS horas FROM ${PUB()}.projeto_tarefa_pessoa
		WHERE PAPEL = 'A' AND TAREFA_ID IN (:tarefas)`, { tarefas: tarefas.map((t) => t.id) });
	const menor = tarefas.reduce((m, t) => (t.inicio < m ? t.inicio : m), inicio);
	const maior = tarefas.reduce((m, t) => (t.fim > m ? t.fim : m), fim);
	const cap = await capacidade(ids, menor, maior);
	for (const t of tarefas) {
		const auxiliares = aux.filter((x) => Number(x.tarefa) === Number(t.id));
		const alocadas = auxiliares.reduce((s, x) => s + (Number(x.horas) || 0), 0);
		const partes = auxiliares.filter((x) => Number(x.horas) > 0).map((x) => ({ colaborador: Number(x.colaborador), minutos: Math.round(Number(x.horas) * 60) }));
		const resto = Math.round(Math.max(0, Number(t.horas) - alocadas) * 60);
		if (Number(t.responsavel_id) > 0 && resto > 0) partes.push({ colaborador: Number(t.responsavel_id), minutos: resto });
		for (const p of partes) {
			if (!resultado.has(p.colaborador)) continue;
			const dias = cap.get(p.colaborador);
			const prazo = [];
			for (let d = paraDia(t.inicio); d <= paraDia(t.fim); d++) prazo.push(paraData(d));
			let uteis = prazo.filter((d) => dias.get(d) && dias.get(d).minutos > 0);
			if (!uteis.length) uteis = prazo;
			const porDia = p.minutos / uteis.length;
			for (const d of uteis) {
				if (d < inicio || d > fim) continue;
				const dia = resultado.get(p.colaborador).get(d) || { minutos: 0, tarefas: [] };
				dia.minutos += porDia;
				dia.tarefas.push({ id: Number(t.id), projeto_id: Number(t.projeto_id), minutos: Math.round(porDia) });
				resultado.get(p.colaborador).set(d, dia);
			}
		}
	}
	for (const dias of resultado.values()) for (const d of dias.values()) d.minutos = Math.round(d.minutos);
	return resultado;
}

module.exports = { capacidade, carga, feriadosDoPeriodo, jornadaPadrao, TIPOS_AUSENCIA, DIAS_SEMANA };
