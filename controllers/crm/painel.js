const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { rtfParaTexto, ehRtf } = require('../../utils/rtf_texto');
const lead = require('./lead');
const leadRegras = require('./lead_regras');
const oportunidade = require('./oportunidade');
const opFiltros = require('./oportunidade_filtros');
const tarefasCrm = require('./oportunidade_tarefas');

/*
 * CRM > Painel do CRM (tela inicial do módulo CRM do SAX Web; não existe no desktop): os indicadores do dia a dia
 * comercial numa consulta só — leads, oportunidades, minhas tarefas e a evolução dos últimos 6 meses.
 *
 * Cada bloco segue a permissão e a visibilidade da tela de origem, com as mesmas condições das listagens:
 *   - leads: 191.01; visibilidade de lead_regras.js (191.11 leads de outros, 191.12 vencidos, empresa da estratégia);
 *   - oportunidades: 190.01; empresa da estratégia (Liberação de filial);
 *   - tarefas: as tarefas abertas do CRM em que o usuário é o responsável (190.01 as de oportunidade, 191.01 as de lead).
 * Bloco sem permissão volta { bloqueado: true, mensagem } (a tela mostra o cadeado com o caminho); o endpoint não
 * responde 403, porque é a tela inicial do módulo.
 *
 * Definições: lead aberto = não convertido e fora de fase que encerra a estratégia (os campos "convertido" e "encerrado" do
 * filtro avançado dos leads, usados quando o indicador abre a listagem); oportunidade
 * aberta/encerrada/atrasada = as mesmas expressões da listagem (oportunidade_filtros.js). O status de oportunidade não
 * distingue ganha de perdida (só "encerra"), então as encerradas do período saem agrupadas pelo status.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const PERIODOS = [7, 30, 90, 180, 365];
const PERIODO_PADRAO = 30;
const MESES_EVOLUCAO = 6;
const LIMITE_GRUPOS = 8;
const LIMITE_LISTAS = 8;
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; ';
const MENSAGEM_OPORTUNIDADES = `Você não tem permissão para consultar as oportunidades.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}190 - CRM Lista de Oportunidades &gt; Marcar Acessar a Tela(Listar) (190.01)</small>`;

const dois = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
const somarDias = (d, dias) => { const n = new Date(d.getFullYear(), d.getMonth(), d.getDate() + dias, 12); return n; };
const num = (v) => Number(v) || 0;
const arred = (v) => Math.round(num(v) * 100) / 100;
const memo = (v) => String((ehRtf(v) ? rtfParaTexto(v) : v) || '').replace(/\s+/g, ' ').trim();

/** Período pedido (dias) e o período anterior do mesmo tamanho, para a comparação. */
function periodoDe(q, hoje = new Date()) {
	const dias = PERIODOS.includes(Number(q.periodo)) ? Number(q.periodo) : PERIODO_PADRAO;
	const base = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), 12);
	const de = somarDias(base, -(dias - 1));
	return { dias, de: iso(de), ate: iso(base), anterior_de: iso(somarDias(de, -dias)), anterior_ate: iso(somarDias(de, -1)) };
}

/** Os últimos 6 meses (o atual por último): [{ mes: 'AAAA-MM' }]. */
function mesesDe(hoje = new Date()) {
	const lista = [];
	for (let i = MESES_EVOLUCAO - 1; i >= 0; i -= 1) {
		const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1, 12);
		lista.push(`${d.getFullYear()}-${dois(d.getMonth() + 1)}`);
	}
	return lista;
}

const porMes = (linhas) => Object.fromEntries(linhas.map((l) => [l.mes, num(l.quantidade)]));
/** Variação percentual sobre o período anterior (null quando não havia nada antes). */
const variacao = (atual, anterior) => (num(anterior) > 0 ? Math.round(((num(atual) - num(anterior)) / num(anterior)) * 1000) / 10 : null);

/* ---------- leads ---------- */

const LEAD_ABERTO = () => `(${leadRegras.CONVERTIDO('l')} = 0 AND UPPER(COALESCE(fa.ENCERRA_ESTRATEGIA, 'False')) <> 'TRUE')`;
const RETORNO_PENDENTE = `(l.DATA_HORA_RETORNO > '1900-01-01' AND COALESCE(l.RETORNO_CONCLUIDO, 'N') <> 'S')`;

async function blocoLeads(req, q, p, meses) {
	if (!(await leadRegras.pode(req, '01'))) return { bloqueado: true, mensagem: leadRegras.mensagemPermissao('01') };
	const eu = num(req.userId);
	const filtro = await lead.condicoes({ estrategia: q.estrategia }, req);
	const meus = q.pessoa === 'eu' ? ` AND (l.lig_id_responsavel = ${eu} OR l.lig_id_operador = ${eu} OR l.LIG_ID_CAPTADOR = ${eu})` : '';
	const onde = `${filtro.sql}${meus}`;
	const repl = { ...filtro.repl, p_de: p.de, p_ate: p.ate, a_de: p.anterior_de, a_ate: p.anterior_ate, m_inicio: `${meses[0]}-01` };
	const aberto = LEAD_ABERTO();
	const noPeriodo = 'l.DATA_CADASTRO BETWEEN :p_de AND :p_ate';

	const [[t], origens, fases, cadastrados, convertidos, retornos] = await Promise.all([
		consultar(`SELECT
				COALESCE(SUM(${noPeriodo}), 0) novos,
				COALESCE(SUM(l.DATA_CADASTRO BETWEEN :a_de AND :a_ate), 0) novos_anterior,
				COALESCE(SUM(${noPeriodo} AND ${leadRegras.CONVERTIDO('l')} = 1), 0) novos_convertidos,
				COALESCE(SUM(${leadRegras.CONVERTIDO('l')} = 1 AND l.DATA_CONVERSAO BETWEEN :p_de AND :p_ate), 0) convertidos,
				COALESCE(SUM(${aberto}), 0) abertos,
				COALESCE(SUM(${aberto} AND ${leadRegras.VENCIDO('l')} = 1), 0) vencidos,
				COALESCE(SUM(${aberto} AND ${RETORNO_PENDENTE} AND DATE(l.DATA_HORA_RETORNO) < CURDATE()), 0) retornos_atrasados,
				COALESCE(SUM(${aberto} AND ${RETORNO_PENDENTE} AND DATE(l.DATA_HORA_RETORNO) = CURDATE()), 0) retornos_hoje,
				COALESCE(SUM(${aberto} AND COALESCE(l.lig_id_responsavel, 0) = 0), 0) sem_vendedor,
				COALESCE(SUM(${aberto} AND UPPER(TRIM(l.PROBABILIDADE)) = 'QUENTE'), 0) quentes
			FROM ${lead.ORIGEM()} ${onde}`, repl),
		consultar(`SELECT COALESCE(NULLIF(TRIM(md.descricao), ''), 'Sem mídia') rotulo, COUNT(*) quantidade,
				COALESCE(SUM(${leadRegras.CONVERTIDO('l')} = 1), 0) convertidos
			FROM ${lead.ORIGEM()} ${onde} AND ${noPeriodo}
			GROUP BY COALESCE(NULLIF(TRIM(md.descricao), ''), 'Sem mídia') ORDER BY quantidade DESC, rotulo LIMIT ${LIMITE_GRUPOS}`, repl),
		consultar(`SELECT COALESCE(l.LIG_ID_FASE, 0) fase, COALESCE(NULLIF(TRIM(fa.DESCRICAO), ''), 'Sem fase') rotulo, COALESCE(fa.COR, 0) cor, COUNT(*) quantidade
			FROM ${lead.ORIGEM()} ${onde} AND ${aberto}
			GROUP BY COALESCE(l.LIG_ID_FASE, 0), COALESCE(NULLIF(TRIM(fa.DESCRICAO), ''), 'Sem fase'), COALESCE(fa.COR, 0)
			ORDER BY quantidade DESC, rotulo`, repl),
		consultar(`SELECT DATE_FORMAT(l.DATA_CADASTRO, '%Y-%m') mes, COUNT(*) quantidade
			FROM ${lead.ORIGEM()} ${onde} AND l.DATA_CADASTRO >= :m_inicio GROUP BY DATE_FORMAT(l.DATA_CADASTRO, '%Y-%m')`, repl),
		consultar(`SELECT DATE_FORMAT(l.DATA_CONVERSAO, '%Y-%m') mes, COUNT(*) quantidade
			FROM ${lead.ORIGEM()} ${onde} AND ${leadRegras.CONVERTIDO('l')} = 1 AND l.DATA_CONVERSAO >= :m_inicio GROUP BY DATE_FORMAT(l.DATA_CONVERSAO, '%Y-%m')`, repl),
		consultar(`SELECT l.ID_LEAD codigo, TRIM(l.DESCRICAO) nome, DATE_FORMAT(l.DATA_HORA_RETORNO, '%Y-%m-%d %H:%i') retorno,
				IF(DATE(l.DATA_HORA_RETORNO) < CURDATE(), 'S', 'N') atrasado, UPPER(TRIM(l.PROBABILIDADE)) probabilidade
			FROM ${lead.ORIGEM()} ${onde} AND ${aberto} AND ${RETORNO_PENDENTE} AND DATE(l.DATA_HORA_RETORNO) <= CURDATE()
			ORDER BY l.DATA_HORA_RETORNO, l.ID_LEAD LIMIT ${LIMITE_LISTAS}`, repl),
	]);

	// Com a estratégia escolhida, as fases seguem a ordem dela (funil); sem ela, as com mais leads primeiro
	let porFase = fases.map((f) => ({ fase: num(f.fase) || null, rotulo: f.rotulo, cor: num(f.cor), quantidade: num(f.quantidade) }));
	if (num(q.estrategia)) {
		const ordem = (await lead.fasesDa(num(q.estrategia))).map((f) => num(f.codigo));
		const posicao = (f) => { const i = ordem.indexOf(num(f.fase)); return i < 0 ? ordem.length : i; };
		porFase = porFase.sort((a, b) => posicao(a) - posicao(b));
	}
	const novos = num(t.novos);
	return {
		bloqueado: false,
		novos, novos_anterior: num(t.novos_anterior), novos_variacao: variacao(t.novos, t.novos_anterior),
		convertidos: num(t.convertidos), novos_convertidos: num(t.novos_convertidos),
		taxa_conversao: novos ? Math.round((num(t.novos_convertidos) / novos) * 1000) / 10 : null,
		abertos: num(t.abertos), vencidos: num(t.vencidos), quentes: num(t.quentes), sem_vendedor: num(t.sem_vendedor),
		retornos_atrasados: num(t.retornos_atrasados), retornos_hoje: num(t.retornos_hoje),
		por_origem: origens.map((o) => ({ rotulo: o.rotulo, quantidade: num(o.quantidade), convertidos: num(o.convertidos) })),
		por_fase: porFase,
		retornos: retornos.map((r) => ({ codigo: num(r.codigo), nome: r.nome || '', retorno: r.retorno, atrasado: r.atrasado, probabilidade: r.probabilidade || '' })),
		meses: { novos: porMes(cadastrados), convertidos: porMes(convertidos) },
	};
}

/* ---------- oportunidades ---------- */

async function blocoOportunidades(req, q, p, meses) {
	if (!(await helper.verificarPermissao('190.01', req.userId))) return { bloqueado: true, mensagem: MENSAGEM_OPORTUNIDADES };
	const eu = num(req.userId);
	const filtro = await oportunidade.condicoes({ estrategia: q.estrategia }, req);
	const meus = q.pessoa === 'eu' ? ` AND (o.LIG_ID_COLABORADOR = ${eu} OR o.COLABORADOR_RESPONSAVEL_ID = ${eu})` : '';
	const repl = { ...filtro.repl, p_de: p.de, p_ate: p.ate, a_de: p.anterior_de, a_ate: p.anterior_ate, m_inicio: `${meses[0]}-01` };
	// Uma linha por oportunidade com o que os indicadores usam (o total é uma subconsulta: calculado uma vez)
	// Datas com IF(... > '1900-01-01'): no MySQL 5.6, NULLIF(data, '0000-00-00') dentro de tabela derivada volta truncado ('202')
	const base = `(SELECT o.ID_OPORTUNIDADE codigo, o.DESCRICAO descricao, ${opFiltros.ENCERRADA} encerrada, ${opFiltros.ATRASADA} atrasada, ${opFiltros.TOTAL()} total,
			IF(o.DATA_CADASTRO > '1900-01-01', o.DATA_CADASTRO, NULL) cadastro, ${opFiltros.TERMINO_EFETIVO} termino, IF(o.DATA_TERMINO > '1900-01-01', o.DATA_TERMINO, NULL) previsao,
			COALESCE(o.LIG_ID_FASE, 0) fase, COALESCE(NULLIF(TRIM(fa.DESCRICAO), ''), 'Sem fase') fase_nome, COALESCE(fa.COR, 0) fase_cor,
			COALESCE(NULLIF(TRIM(st.NOME_EXTERNO), ''), 'Sem status') status_nome, COALESCE(st.COR, 0) status_cor,
			COALESCE(${opFiltros.nomeVend('col')}, 'Sem colaborador') colaborador_nome, UPPER(TRIM(o.PROBABILIDADE)) probabilidade,
			TRIM(COALESCE(NULLIF(TRIM(cli.APELIDO), ''), cli.NOME)) cliente_nome
		FROM ${oportunidade.ORIGEM()} ${filtro.sql}${meus}) x`;

	const [[t], fases, status, colaboradores, probabilidades, proximas, novasMes, encerradasMes] = await Promise.all([
		consultar(`SELECT
				COALESCE(SUM(x.encerrada = 'N'), 0) abertas, COALESCE(SUM(IF(x.encerrada = 'N', x.total, 0)), 0) valor_aberto,
				COALESCE(SUM(x.atrasada = 'S'), 0) atrasadas, COALESCE(SUM(IF(x.atrasada = 'S', x.total, 0)), 0) valor_atrasado,
				COALESCE(SUM(x.cadastro BETWEEN :p_de AND :p_ate), 0) novas, COALESCE(SUM(IF(x.cadastro BETWEEN :p_de AND :p_ate, x.total, 0)), 0) valor_novas,
				COALESCE(SUM(x.cadastro BETWEEN :a_de AND :a_ate), 0) novas_anterior,
				COALESCE(SUM(x.encerrada = 'S' AND x.termino BETWEEN :p_de AND :p_ate), 0) encerradas,
				COALESCE(SUM(IF(x.encerrada = 'S' AND x.termino BETWEEN :p_de AND :p_ate, x.total, 0)), 0) valor_encerradas
			FROM ${base}`, repl),
		consultar(`SELECT x.fase, x.fase_nome rotulo, x.fase_cor cor, COUNT(*) quantidade, COALESCE(SUM(x.total), 0) total
			FROM ${base} WHERE x.encerrada = 'N' GROUP BY x.fase, x.fase_nome, x.fase_cor ORDER BY total DESC, quantidade DESC, rotulo`, repl),
		consultar(`SELECT x.status_nome rotulo, x.status_cor cor, COUNT(*) quantidade, COALESCE(SUM(x.total), 0) total
			FROM ${base} WHERE x.encerrada = 'S' AND x.termino BETWEEN :p_de AND :p_ate
			GROUP BY x.status_nome, x.status_cor ORDER BY quantidade DESC, rotulo LIMIT ${LIMITE_GRUPOS}`, repl),
		consultar(`SELECT x.colaborador_nome rotulo, COUNT(*) quantidade, COALESCE(SUM(x.total), 0) total
			FROM ${base} WHERE x.encerrada = 'N' GROUP BY x.colaborador_nome ORDER BY total DESC, quantidade DESC, rotulo LIMIT ${LIMITE_GRUPOS}`, repl),
		consultar(`SELECT x.probabilidade, COUNT(*) quantidade, COALESCE(SUM(x.total), 0) total
			FROM ${base} WHERE x.encerrada = 'N' GROUP BY x.probabilidade`, repl),
		consultar(`SELECT x.codigo, x.descricao, x.cliente_nome, DATE_FORMAT(x.previsao, '%Y-%m-%d') previsao, x.total, x.atrasada, x.fase_nome, x.probabilidade
			FROM ${base} WHERE x.encerrada = 'N' AND x.previsao IS NOT NULL ORDER BY x.previsao, x.codigo LIMIT ${LIMITE_LISTAS}`, repl),
		consultar(`SELECT DATE_FORMAT(x.cadastro, '%Y-%m') mes, COUNT(*) quantidade FROM ${base} WHERE x.cadastro >= :m_inicio GROUP BY DATE_FORMAT(x.cadastro, '%Y-%m')`, repl),
		consultar(`SELECT DATE_FORMAT(x.termino, '%Y-%m') mes, COUNT(*) quantidade FROM ${base}
			WHERE x.encerrada = 'S' AND x.termino >= :m_inicio GROUP BY DATE_FORMAT(x.termino, '%Y-%m')`, repl),
	]);

	let porFase = fases.map((f) => ({ fase: num(f.fase) || null, rotulo: f.rotulo, cor: num(f.cor), quantidade: num(f.quantidade), total: arred(f.total) }));
	if (num(q.estrategia)) {
		const ordem = (await oportunidade.fasesDa(num(q.estrategia))).map((f) => num(f.fase));
		const posicao = (f) => { const i = ordem.indexOf(num(f.fase)); return i < 0 ? ordem.length : i; };
		porFase = porFase.sort((a, b) => posicao(a) - posicao(b));
	}
	const prob = (valor) => probabilidades.find((x) => x.probabilidade === valor) || {};
	return {
		bloqueado: false,
		abertas: num(t.abertas), valor_aberto: arred(t.valor_aberto), atrasadas: num(t.atrasadas), valor_atrasado: arred(t.valor_atrasado),
		ticket_medio: num(t.abertas) ? arred(num(t.valor_aberto) / num(t.abertas)) : 0,
		novas: num(t.novas), valor_novas: arred(t.valor_novas), novas_anterior: num(t.novas_anterior), novas_variacao: variacao(t.novas, t.novas_anterior),
		encerradas: num(t.encerradas), valor_encerradas: arred(t.valor_encerradas),
		por_fase: porFase,
		por_status: status.map((s) => ({ rotulo: s.rotulo, cor: num(s.cor), quantidade: num(s.quantidade), total: arred(s.total) })),
		por_colaborador: colaboradores.map((c) => ({ rotulo: c.rotulo, quantidade: num(c.quantidade), total: arred(c.total) })),
		por_probabilidade: opFiltros.PROBABILIDADES.map((x) => ({ valor: x.valor, rotulo: x.texto, quantidade: num(prob(x.valor).quantidade), total: arred(prob(x.valor).total) })),
		proximas: proximas.map((o) => ({
			codigo: num(o.codigo), descricao: memo(o.descricao).slice(0, 150), cliente: o.cliente_nome || '', previsao: o.previsao, total: arred(o.total),
			atrasada: o.atrasada, fase: o.fase_nome, probabilidade: o.probabilidade || '',
		})),
		meses: { novas: porMes(novasMes), encerradas: porMes(encerradasMes) },
	};
}

/* ---------- minhas tarefas ---------- */

async function blocoTarefas(req) {
	const vazio = { disponivel: false, abertas: 0, atrasadas: 0, hoje: 0, proximas: [] };
	if (!(await tarefasCrm.disponivel())) return vazio;
	const [oport, leads] = await Promise.all([tarefasCrm.pode(req, 'consultar', 'O'), tarefasCrm.pode(req, 'consultar', 'L')]);
	if (!oport && !leads) return { ...vazio, disponivel: true };
	const visiveis = await tarefasCrm.condicaoRegistrosVisiveis(req, 't', { O: { consultar: !!oport }, L: { consultar: !!leads } });
	const onde = `t.CRM_TIPO IN ('O', 'L') AND t.RESPONSAVEL_ID = :eu AND t.SITUACAO IN (:abertas) AND ${visiveis}`;
	const repl = { eu: num(req.userId), abertas: tarefasCrm.SITUACOES_ABERTAS };
	const [[t], proximas] = await Promise.all([
		consultar(`SELECT COUNT(*) abertas, COALESCE(SUM(t.FIM_PREVISTO < CURDATE()), 0) atrasadas, COALESCE(SUM(DATE(t.FIM_PREVISTO) = CURDATE()), 0) hoje
			FROM ${PUB()}.projeto_tarefa t WHERE ${onde}`, repl),
		consultar(`SELECT t.ID codigo, TRIM(t.TITULO) titulo, DATE_FORMAT(t.FIM_PREVISTO, '%Y-%m-%d') prazo, t.CRM_TIPO tipo, t.CRM_ID registro,
				IF(t.FIM_PREVISTO IS NOT NULL AND t.FIM_PREVISTO < CURDATE(), 'S', 'N') atrasada, ${tarefasCrm.nomeSql('t')} registro_nome
			FROM ${PUB()}.projeto_tarefa t WHERE ${onde}
			ORDER BY COALESCE(t.FIM_PREVISTO, '9999-12-31'), t.PRIORIDADE DESC, t.ID LIMIT ${LIMITE_LISTAS}`, repl),
	]);
	return {
		disponivel: true, abertas: num(t.abertas), atrasadas: num(t.atrasadas), hoje: num(t.hoje),
		proximas: proximas.map((x) => ({
			codigo: num(x.codigo), titulo: x.titulo || '', prazo: x.prazo || null, atrasada: x.atrasada, tipo: x.tipo,
			origem: `${tarefasCrm.TIPOS[x.tipo].nome} nº ${num(x.registro)}${memo(x.registro_nome) ? ` — ${memo(x.registro_nome).slice(0, 80)}` : ''}`,
			link: tarefasCrm.TIPOS[x.tipo].link(num(x.registro)),
		})),
	};
}

/* ---------- endpoint ---------- */

/** Estratégias das empresas liberadas ao usuário, para o filtro do painel. */
async function estrategiasDo(req) {
	const linhas = await consultar(`SELECT est.ID_ESTRATEGIA codigo, TRIM(est.DESCRICAO) nome FROM ${PRI()}.crm_estrategia est
		WHERE 1 = 1${await filiais.condicao(req, 'est.LIG_ID_EMPRESA')} ORDER BY est.DESCRICAO, est.ID_ESTRATEGIA`);
	return linhas.map((e) => ({ codigo: num(e.codigo), nome: e.nome || '' }));
}

/**
 * GET /crm_painel — periodo (7, 30, 90, 180 ou 365 dias; padrão 30), estrategia (código) e pessoa ('eu' = só os leads
 * e as oportunidades em que o usuário é vendedor, operador, captador, colaborador ou responsável).
 * Devolve { periodo, filtros, estrategias, leads, oportunidades, tarefas, evolucao }.
 */
async function painel(req, res) {
	const q = { periodo: (req.query || {}).periodo, pessoa: (req.query || {}).pessoa === 'eu' ? 'eu' : '', estrategia: num((req.query || {}).estrategia) || '' };
	const p = periodoDe(q);
	const meses = mesesDe();
	try {
		const estrategias = await estrategiasDo(req);
		// Estratégia de empresa não liberada (ou que não existe): o painel ignora o filtro
		if (q.estrategia && !estrategias.some((e) => e.codigo === q.estrategia)) q.estrategia = '';
		const [leads, oportunidades, tarefas] = await Promise.all([
			blocoLeads(req, q, p, meses), blocoOportunidades(req, q, p, meses), blocoTarefas(req),
		]);
		const evolucao = meses.map((mes) => ({
			mes,
			leads_novos: leads.bloqueado ? null : leads.meses.novos[mes] || 0,
			leads_convertidos: leads.bloqueado ? null : leads.meses.convertidos[mes] || 0,
			oportunidades_novas: oportunidades.bloqueado ? null : oportunidades.meses.novas[mes] || 0,
			oportunidades_encerradas: oportunidades.bloqueado ? null : oportunidades.meses.encerradas[mes] || 0,
		}));
		delete leads.meses;
		delete oportunidades.meses;
		res.json({ periodo: p, filtros: { estrategia: q.estrategia || null, pessoa: q.pessoa }, estrategias, leads, oportunidades, tarefas, evolucao });
	} catch (erro) {
		console.error('Erro ao montar o painel do CRM:', erro);
		res.status(500).json({ message: 'Erro ao carregar o painel do CRM.' });
	}
}

module.exports = { painel, periodoDe, mesesDe, variacao, PERIODOS, PERIODO_PADRAO };
