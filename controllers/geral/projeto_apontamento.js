const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const parametrosWeb = require('../../utils/parametros_web');
const { ASSUNTOS } = require('../../utils/parametros_catalogo');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const F = require('./projeto_apontamento_filtros');
const T = require('./projeto_tarefa')._interno;

/*
 * Projetos > Horas (gestão de projetos, etapa 3; decisões 4, 11, 12, 13 e 20 em docs/projetos/gestao_projetos_decisoes.md).
 *
 * Apontamento = horas de um colaborador num projeto: na tarefa (projeto e atividade vêm dela) ou direto na atividade /
 * no projeto quando ele não usa tarefas. Três formas de lançar: manual (data, início/fim ou duração), cronômetro
 * (um por pessoa, com pausa) e semana (grade tarefa × dia). Regras:
 *  - 1046.01 lança as próprias horas; 1046.02 lança, altera e exclui as de outros. O projeto precisa ser visível
 *    para quem lança (mesma regra das tarefas: 1045.07 ou participar do projeto).
 *  - Sem data futura; mês fechado (projeto_periodo_fechado) não aceita lançar, alterar nem excluir: só depois de
 *    reabrir (1046.05). Com início e fim, a mesma pessoa não pode ter horários sobrepostos no dia. Limite de horas por
 *    pessoa no dia (parâmetro, 0 = sem limite).
 *  - Custo/hora vigente na data (colaborador_custo_hora) copiado no lançamento; custo só aparece com 1046.04.
 *  - Aprovação (parâmetro "Aprovar as horas apontadas", padrão Não): 1046.03 aprova, rejeita (com motivo, avisa no
 *    sino) ou volta para lançado; ninguém aprova as próprias horas (exceto supervisor). Hora aprovada não muda nem sai
 *    (o aprovador volta para lançado antes); a rejeitada, ao ser corrigida, volta para lançado.
 *  - Quem vê: as próprias sempre; as de todos (dos projetos visíveis) com 1046.02, 1046.03 ou 1046.04; o responsável
 *    do projeto vê as do seu projeto.
 *  - Log de auditoria (projeto_apontamento) em toda inclusão, alteração, exclusão, aprovação e rejeição.
 */

const PERMISSAO = { proprias: '1046.01', outros: '1046.02', aprovar: '1046.03', custo: '1046.04', reabrir: '1046.05', relatorios: '1046.06' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Gerenciamento de Projeto &gt; Cadastro &gt; 1046 - Apontamento de horas';
const NOME_FUNCAO = {
	[PERMISSAO.proprias]: 'Lançar as próprias', [PERMISSAO.outros]: 'Lançar para outros', [PERMISSAO.aprovar]: 'Aprovar',
	[PERMISSAO.custo]: 'Ver custo', [PERMISSAO.reabrir]: 'Reabrir período', [PERMISSAO.relatorios]: 'Relatórios',
};
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => db.query(sql, { replacements, transaction, type: QueryTypes.SELECT });
const executar = (sql, replacements = {}, transaction, type = QueryTypes.UPDATE) => db.query(sql, { replacements, transaction, type });

const SITUACAO_NOME = Object.fromEntries(F.SITUACOES.map((s) => [s.valor, s.texto]));
const ORIGEM_NOME = Object.fromEntries(F.ORIGENS.map((s) => [s.valor, s.texto]));
const MAX_DESCRICAO = 1000;
const MAX_MINUTOS_DIA = 24 * 60;

const ROTULOS = {
	colaborador: 'Colaborador', data: 'Data', horario: 'Horário', horas: 'Horas', projeto: 'Projeto', atividade: 'Atividade',
	tarefa: 'Tarefa', descricao: 'O que foi feito', faturavel: 'Faturável', situacao: 'Situação', motivo_rejeicao: 'Motivo da rejeição',
	origem: 'Origem', custo_hora: 'Custo/hora',
};
const LOG = { tabela: 'projeto_apontamento', entidade: 'Apontamento de horas', rotulos: ROTULOS };

function semPermissao(res, acao, codigo) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${NOME_FUNCAO[codigo]} (${codigo})</small>`,
	});
}

const agora = T.agora;
const hoje = () => agora().slice(0, 10);
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const dataValida = (v) => {
	const s = String(v || '').slice(0, 10);
	return DATA.test(s) && s > '1900-01-01' && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s ? s : null;
};
const dataTexto = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
const dataBr = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;

/** "08:30" / "8:30" / "0830" → minutos do dia, null (vazio) ou NaN (inválido). */
function hora(v) {
	if (v === null || v === undefined || String(v).trim() === '') return null;
	const m = String(v).trim().match(/^(\d{1,2}):?(\d{2})(?::\d{2})?$/);
	if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return NaN;
	return Number(m[1]) * 60 + Number(m[2]);
}
const horaTexto = (min) => (min === null || min === undefined ? null : `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`);

/** Duração da tela: minutos (número), "1:30", "1h30", "1,5" ou "1.5" horas → minutos, null ou NaN. */
function duracao(body) {
	if (body.minutos !== undefined && body.minutos !== null && String(body.minutos).trim() !== '') {
		const m = Number(body.minutos);
		return Number.isFinite(m) ? Math.round(m) : NaN;
	}
	const v = body.duracao ?? body.horas;
	if (v === null || v === undefined || String(v).trim() === '') return null;
	const t = String(v).trim().toLowerCase().replace(/\s+/g, '');
	let m = t.match(/^(\d{1,2})(?::|h)(\d{1,2})?m?$/);
	if (m) return Number(m[1]) * 60 + Number(m[2] || 0);
	m = t.match(/^(\d{1,2})(?:[.,](\d+))?h?$/);
	if (m) return Math.round(Number(`${m[1]}.${m[2] || 0}`) * 60);
	m = t.match(/^(\d{1,4})m(?:in)?$/);
	if (m) return Number(m[1]);
	return NaN;
}
const horasTexto = (min) => {
	const h = Math.floor(n(min) / 60);
	const m = n(min) % 60;
	return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
};

// ------------------------------------------------------------------------------------------------
// Acesso e parâmetros
// ------------------------------------------------------------------------------------------------

/** O que o usuário pode nas horas: próprias, de outros, aprovar, ver custo, reabrir; e a visão de projetos. */
async function acesso(req) {
	const tarefas = await T.acesso(req);
	const v = (c) => helper.verificarPermissao(c, req.userId);
	const [proprias, outros, aprovar, custo, reabrir, relatorios] = await Promise.all(
		[PERMISSAO.proprias, PERMISSAO.outros, PERMISSAO.aprovar, PERMISSAO.custo, PERMISSAO.reabrir, PERMISSAO.relatorios].map(v));
	return {
		eu: tarefas.eu, todosProjetos: tarefas.todos, supervisor: tarefas.supervisor,
		proprias: !!proprias, outros: !!outros, aprovar: !!aprovar, custo: !!custo, reabrir: !!reabrir, relatorios: !!relatorios,
		// vê as horas de todos (nos projetos visíveis)
		verTodos: !!(outros || aprovar || custo),
	};
}

/** Parâmetros da etapa (principal.parametros_web): { aprovacao: bool, limiteMinutos: 0 = sem limite }. */
async function parametros() {
	const cat = ASSUNTOS.projetos.sistema;
	const v = await parametrosWeb.ler({ projeto_apontamento_aprovacao: cat.projeto_apontamento_aprovacao, projeto_apontamento_limite_dia: cat.projeto_apontamento_limite_dia });
	return { aprovacao: v.projeto_apontamento_aprovacao === 'S', limiteMinutos: Math.round(n(v.projeto_apontamento_limite_dia) * 60) };
}

/** Condição de visibilidade dos apontamentos (apelido "a") para a listagem. */
function condicaoVisiveis(ac) {
	const proprias = 'a.COLABORADOR_ID = :eu';
	const doMeuProjeto = `a.PROJETO_ID IN (SELECT p.ID_PROJETO FROM ${PUB()}.projeto p WHERE p.LIG_ID_RESPONSAVEL = :eu)`;
	if (!ac.verTodos) return `(${proprias} OR ${doMeuProjeto})`;
	if (ac.todosProjetos) return '';
	return `(${proprias} OR ${T.condicaoProjetosVisiveis('a.PROJETO_ID')})`;
}

async function mesesFechados(meses) {
	if (!meses.length) return new Set();
	const linhas = await consultar(`SELECT MES mes FROM ${PUB()}.projeto_periodo_fechado WHERE MES IN (:meses)`, { meses });
	return new Set(linhas.map((l) => l.mes));
}
const mesDe = (data) => String(data).slice(0, 7);
const mesBr = (mes) => `${mes.slice(5, 7)}/${mes.slice(0, 4)}`;
const avisoFechado = (mes) => `O mês ${mesBr(mes)} está fechado para o apontamento de horas. Para lançar, alterar ou excluir horas nele, quem tem a permissão Reabrir período (1046.05) precisa reabrir o mês em Projetos > Horas > Apontamentos > Períodos.`;

/** Custo/hora vigente do colaborador na data (ou null). */
async function custoVigente(colaborador, data, transaction) {
	const [l] = await consultar(`SELECT CUSTO_HORA custo FROM ${PUB()}.colaborador_custo_hora
		WHERE COLABORADOR_ID = :colaborador AND VIGENCIA_INICIO <= :data ORDER BY VIGENCIA_INICIO DESC LIMIT 1`, { colaborador, data }, transaction);
	return l ? Number(l.custo) : null;
}

// ------------------------------------------------------------------------------------------------
// Leitura
// ------------------------------------------------------------------------------------------------

const SELECT_BASE = () => `a.ID id, a.PROJETO_ID projeto_id, a.ATIVIDADE_ID atividade_id, a.TAREFA_ID tarefa_id, a.COLABORADOR_ID colaborador_id,
	DATE_FORMAT(a.DATA, '%Y-%m-%d') data, TIME_FORMAT(a.INICIO, '%H:%i') inicio, TIME_FORMAT(a.FIM, '%H:%i') fim, a.MINUTOS minutos,
	a.DESCRICAO descricao, a.FATURAVEL faturavel, a.CUSTO_HORA custo_hora, ROUND(a.MINUTOS / 60 * a.CUSTO_HORA, 2) custo,
	a.ORIGEM origem, a.SITUACAO situacao, a.MOTIVO_REJEICAO motivo_rejeicao, a.APROVADOR_ID aprovador_id,
	DATE_FORMAT(a.DATA_APROVACAO, '%Y-%m-%d %H:%i') data_aprovacao, a.USUARIO_ID usuario_id,
	DATE_FORMAT(a.DATA_CADASTRO, '%Y-%m-%d %H:%i') data_cadastro,
	${F.NOME.projeto()} nome_projeto, ${F.NOME.atividade()} nome_atividade, ${F.NOME.tarefa()} nome_tarefa,
	${F.NOME.colaborador()} nome_colaborador, ${F.NOME.lancadoPor()} nome_lancado_por, ${F.NOME.aprovador()} nome_aprovador,
	${F.NOME.gerente()} gerente_id`;

const ORDENACOES = {
	id: 'a.ID', data: 'a.DATA', minutos: 'a.MINUTOS', faturavel: 'a.FATURAVEL', situacao: 'a.SITUACAO', origem: 'a.ORIGEM',
	custo_hora: 'a.CUSTO_HORA', custo: 'custo', nome_colaborador: 'nome_colaborador', nome_projeto: 'nome_projeto',
	nome_atividade: 'nome_atividade', nome_tarefa: 'nome_tarefa', nome_aprovador: 'nome_aprovador', nome_lancado_por: 'nome_lancado_por',
	data_cadastro: 'a.DATA_CADASTRO',
};
function ordemPedida(ordem, extras, ac) {
	let lista = [];
	try { lista = typeof ordem === 'string' ? JSON.parse(ordem) : Array.isArray(ordem) ? ordem : []; } catch (e) { lista = []; }
	const partes = [];
	for (const o of Array.isArray(lista) ? lista : []) {
		const campo = o && o.campo;
		if ((campo === 'custo' || campo === 'custo_hora') && !ac.custo) continue;
		const expr = ORDENACOES[campo] || (extras.includes(String(campo).replace(/^col_/, '')) ? `col_${String(campo).replace(/^col_/, '')}` : null);
		if (expr) partes.push(`${expr} ${String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}`);
	}
	return [...partes, 'a.DATA DESC', 'a.INICIO DESC', 'a.ID DESC'].join(', ');
}

/** Filtros da barra: texto, colaborador, projeto, tarefa, atividade, período, situação, faturável, minhas. */
function condicoes(q, ac) {
	const where = [];
	const repl = { eu: ac.eu };
	const visiveis = condicaoVisiveis(ac);
	if (visiveis) where.push(visiveis);
	const texto = String(q.texto || '').trim();
	if (texto) {
		if (/^\d+=$/.test(texto)) { where.push('a.ID = :codigoExato'); repl.codigoExato = Number(texto.slice(0, -1)); }
		else {
			texto.split(/\s+/).slice(0, 6).forEach((p, i) => {
				repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
				where.push(`(a.DESCRICAO LIKE :t${i} OR ${F.NOME.projeto()} LIKE :t${i} OR ${F.NOME.tarefa()} LIKE :t${i} OR ${F.NOME.colaborador()} LIKE :t${i}${/^\d+$/.test(p) ? ` OR a.ID = ${Number(p)} OR a.TAREFA_ID = ${Number(p)}` : ''})`);
			});
		}
	}
	if (q.minhas === '1') where.push('a.COLABORADOR_ID = :eu');
	for (const [param, coluna] of [['colaborador_id', 'a.COLABORADOR_ID'], ['projeto_id', 'a.PROJETO_ID'], ['tarefa_id', 'a.TAREFA_ID'], ['atividade_id', 'a.ATIVIDADE_ID']]) {
		const v = Number(q[param]) || 0;
		if (v > 0) { where.push(`${coluna} = :${param}`); repl[param] = v; }
	}
	const ini = dataValida(q.inicio);
	const fim = dataValida(q.fim);
	if (ini) { where.push('a.DATA >= :ini'); repl.ini = ini; }
	if (fim) { where.push('a.DATA <= :fim'); repl.fim = fim; }
	const situacoes = String(q.situacao || '').split(',').filter((s) => SITUACAO_NOME[s]);
	if (situacoes.length) { where.push('a.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	if (q.faturavel === 'S' || q.faturavel === 'N') { where.push('a.FATURAVEL = :faturavel'); repl.faturavel = q.faturavel; }
	return { where, repl };
}

/** Direitos de alterar/excluir/aprovar um apontamento já carregado. */
function direitosDe(a, ac, par, fechados) {
	const meu = Number(a.colaborador_id) === ac.eu || Number(a.usuario_id) === ac.eu;
	const fechado = fechados.has(mesDe(a.data));
	const dono = (Number(a.colaborador_id) === ac.eu && ac.proprias) || ac.outros;
	const alterar = !fechado && a.situacao !== 'A' && (dono || (meu && ac.proprias));
	const aprovarProprio = Number(a.colaborador_id) !== ac.eu || ac.supervisor;
	return {
		pode_alterar: alterar, pode_excluir: alterar,
		pode_aprovar: !fechado && ac.aprovar && aprovarProprio && a.situacao !== 'A',
		pode_rejeitar: !fechado && ac.aprovar && aprovarProprio && a.situacao !== 'R',
		pode_voltar: !fechado && ac.aprovar && a.situacao !== 'L',
		mes_fechado: fechado,
		aprovacao: par.aprovacao,
	};
}

function semCusto(linha, ac) {
	const num = (v) => (v === null || v === undefined ? null : Number(v));
	if (ac.custo) return { ...linha, custo_hora: num(linha.custo_hora), custo: num(linha.custo) };
	const { custo_hora, custo, ...resto } = linha;
	return resto;
}

/** GET /projeto_apontamento */
module.exports.index = async function (req, res) {
	try {
		const ac = await acesso(req);
		if (!ac.proprias && !ac.verTodos) return semPermissao(res, 'consultar o apontamento de horas', PERMISSAO.proprias);
		const q = req.query;
		const { where, repl } = condicoes(q, ac);
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, F.campos(), { permitido: await F.permitido(req) });
				if (compilado.sql) { where.push(compilado.sql); Object.assign(repl, compilado.repl); }
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const de = `FROM ${PUB()}.projeto_apontamento a ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
		const [tot] = await consultar(`SELECT COUNT(*) total, COALESCE(SUM(IF(a.SITUACAO <> 'R', a.MINUTOS, 0)), 0) minutos,
			COALESCE(SUM(IF(a.SITUACAO = 'L', a.MINUTOS, 0)), 0) lancados, COALESCE(SUM(IF(a.SITUACAO = 'A', a.MINUTOS, 0)), 0) aprovados,
			COALESCE(SUM(IF(a.SITUACAO = 'R', a.MINUTOS, 0)), 0) rejeitados, COALESCE(SUM(IF(a.FATURAVEL = 'S' AND a.SITUACAO <> 'R', a.MINUTOS, 0)), 0) faturaveis,
			COALESCE(SUM(IF(a.SITUACAO <> 'R', ROUND(a.MINUTOS / 60 * a.CUSTO_HORA, 2), 0)), 0) custo,
			COALESCE(SUM(IF(a.SITUACAO <> 'R' AND a.CUSTO_HORA IS NULL, a.MINUTOS, 0)), 0) sem_custo ${de}`, repl);
		const totais = {
			minutos: n(tot.minutos), lancados: n(tot.lancados), aprovados: n(tot.aprovados), rejeitados: n(tot.rejeitados), faturaveis: n(tot.faturaveis),
			...(ac.custo ? { custo: r2(tot.custo), minutos_sem_custo: n(tot.sem_custo) } : {}),
		};
		if (q.somente_total === '1') return res.json({ total: n(tot.total), totais });

		const catalogo = F.colunas();
		const permitido = await F.permitido(req);
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
		const limit = q.limit === undefined || q.limit === '' || Number.isNaN(parseInt(q.limit, 10)) ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${Math.min(limit, 5000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const dados = await consultar(`SELECT ${SELECT_BASE()}${colunasGrid.selectExtra(catalogo, extras)} ${de}
			ORDER BY ${ordemPedida(q.ordem, extras, ac)}${pagina}`, repl);
		const par = await parametros();
		const fechados = await mesesFechados([...new Set(dados.map((d) => mesDe(d.data)))]);
		res.json({
			total: n(tot.total), totais, aprovacao: par.aprovacao,
			data: dados.map((d) => semCusto({ ...d, ...direitosDe(d, ac, par, fechados) }, ac)),
		});
	} catch (erro) {
		console.error('Erro ao listar os apontamentos de horas:', erro);
		res.status(500).json({ message: 'Erro ao listar os apontamentos de horas.' });
	}
};

/** GET /projeto_apontamento/filtros */
module.exports.filtros = (req, res) => F.catalogo(req, res);

async function carregar(codigo, transaction) {
	const [a] = await consultar(`SELECT ${SELECT_BASE()} FROM ${PUB()}.projeto_apontamento a WHERE a.ID = :codigo`, { codigo }, transaction);
	return a || null;
}

/** Apontamento que o usuário pode ver (ou null). */
async function apontamentoVisivel(codigo, ac) {
	const a = codigo ? await carregar(codigo) : null;
	if (!a) return null;
	if (Number(a.colaborador_id) === ac.eu || Number(a.gerente_id) === ac.eu) return a;
	if (!ac.verTodos) return null;
	return (await T.projetoVisivel({ eu: ac.eu, todos: ac.todosProjetos }, a.projeto_id)) ? a : null;
}
const naoEncontrado = (res, id) => res.status(404).json({ message: `Apontamento ${id} não encontrado ou de um projeto de que você não participa.` });

/** GET /projeto_apontamento/contexto — permissões, parâmetros e o cronômetro do usuário (para as telas). */
module.exports.contexto = async function (req, res) {
	try {
		const ac = await acesso(req);
		const par = await parametros();
		const meses = [mesDe(hoje())];
		const d = new Date(`${hoje()}T12:00:00Z`);
		d.setUTCMonth(d.getUTCMonth() - 1);
		meses.push(d.toISOString().slice(0, 7));
		const fechados = await mesesFechados(meses);
		res.json({
			eu: ac.eu, aprovacao: par.aprovacao, limite_minutos_dia: par.limiteMinutos,
			permissoes: { proprias: ac.proprias, outros: ac.outros, aprovar: ac.aprovar, custo: ac.custo, reabrir: ac.reabrir, relatorios: ac.relatorios },
			meses_fechados: [...fechados], cronometro: await cronometroDe(ac.eu),
		});
	} catch (erro) {
		console.error('Erro ao montar o contexto do apontamento:', erro);
		res.status(500).json({ message: 'Erro ao carregar o apontamento de horas.' });
	}
};

/** GET /projeto_apontamento/:id */
module.exports.read = async function (req, res) {
	try {
		const ac = await acesso(req);
		if (!ac.proprias && !ac.verTodos) return semPermissao(res, 'consultar o apontamento de horas', PERMISSAO.proprias);
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const a = await apontamentoVisivel(codigo, ac);
		if (!a) return naoEncontrado(res, req.params.id);
		const par = await parametros();
		res.json(semCusto({ ...a, ...direitosDe(a, ac, par, await mesesFechados([mesDe(a.data)])) }, ac));
	} catch (erro) {
		console.error('Erro ao ler o apontamento:', erro);
		res.status(500).json({ message: 'Erro ao ler o apontamento de horas.' });
	}
};

/** GET /projeto_apontamento/tarefa/:id — horas da tarefa (para a seção Horas da tarefa): totais e lançamentos. */
module.exports.daTarefa = async function (req, res) {
	try {
		const tac = await T.acesso(req);
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const tarefa = codigo ? await consultar(`SELECT ID id, PROJETO_ID projeto_id, HORAS_PREVISTAS horas_previstas FROM ${PUB()}.projeto_tarefa WHERE ID = :codigo`, { codigo }) : [];
		if (!tarefa.length || !(await T.projetoVisivel(tac, tarefa[0].projeto_id))) return res.status(404).json({ message: `Tarefa ${req.params.id} não encontrada ou de um projeto de que você não participa.` });
		const ac = await acesso(req);
		const par = await parametros();
		// A tarefa e as subtarefas (até 3 níveis): a mãe soma as horas das filhas
		const ids = [codigo];
		let nivel = [codigo];
		for (let i = 0; i < 2 && nivel.length; i++) {
			nivel = (await consultar(`SELECT ID id FROM ${PUB()}.projeto_tarefa WHERE PAI_ID IN (:nivel)`, { nivel })).map((l) => Number(l.id));
			ids.push(...nivel);
		}
		const linhas = await consultar(`SELECT ${SELECT_BASE()} FROM ${PUB()}.projeto_apontamento a WHERE a.TAREFA_ID IN (:ids)
			ORDER BY a.DATA DESC, a.INICIO DESC, a.ID DESC LIMIT 200`, { ids });
		const [tot] = await consultar(`SELECT COALESCE(SUM(IF(a.SITUACAO <> 'R', a.MINUTOS, 0)), 0) minutos,
			COALESCE(SUM(IF(a.SITUACAO = 'A', a.MINUTOS, 0)), 0) aprovados, COALESCE(SUM(IF(a.SITUACAO = 'L', a.MINUTOS, 0)), 0) lancados,
			COALESCE(SUM(IF(a.SITUACAO <> 'R', ROUND(a.MINUTOS / 60 * a.CUSTO_HORA, 2), 0)), 0) custo, COUNT(*) quantidade
			FROM ${PUB()}.projeto_apontamento a WHERE a.TAREFA_ID IN (:ids)`, { ids });
		const fechados = await mesesFechados([...new Set(linhas.map((d) => mesDe(d.data)))]);
		res.json({
			horas_previstas: tarefa[0].horas_previstas === null ? null : Number(tarefa[0].horas_previstas),
			totais: { minutos: n(tot.minutos), aprovados: n(tot.aprovados), lancados: n(tot.lancados), quantidade: n(tot.quantidade), ...(ac.custo ? { custo: r2(tot.custo) } : {}) },
			aprovacao: par.aprovacao,
			pode_lancar: ac.proprias || ac.outros,
			// Sem ver as horas de todos, o usuário vê só as próprias linhas (os totais da tarefa continuam completos)
			data: linhas.filter((d) => ac.verTodos || Number(d.colaborador_id) === ac.eu || Number(d.gerente_id) === ac.eu)
				.map((d) => semCusto({ ...d, ...direitosDe(d, ac, par, fechados) }, ac)),
		});
	} catch (erro) {
		console.error('Erro ao ler as horas da tarefa:', erro);
		res.status(500).json({ message: 'Erro ao carregar as horas da tarefa.' });
	}
};

// ------------------------------------------------------------------------------------------------
// Gravação
// ------------------------------------------------------------------------------------------------

/**
 * Confere e monta o apontamento a gravar. `atual` = o que está gravado (alteração) ou null. Devolve
 * { dados, problemas }; os problemas são frases para o usuário (422).
 */
async function montar(body, atual, ac, par, { origem = 'M' } = {}) {
	const problemas = [];
	const base = atual || {};
	const tem = (k) => Object.prototype.hasOwnProperty.call(body, k);

	// Colaborador: o próprio por padrão; outro só com 1046.02
	const colaborador = tem('colaborador_id') ? Number(body.colaborador_id) || 0 : Number(base.colaborador_id) || ac.eu;
	if (!colaborador) problemas.push('Informe o colaborador.');
	else if (colaborador !== ac.eu && !ac.outros) problemas.push(`Você só pode lançar as próprias horas. Para lançar para outra pessoa, solicite a um supervisor a liberação no caminho: ${CAMINHO.replace(/&gt;/g, '>')} > Marcar Lançar para outros (1046.02).`);
	else {
		const [v] = await consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome, ATIVO ativo FROM ${PUB()}.cad_vend WHERE CODIGO = :colaborador`, { colaborador });
		if (!v) problemas.push(`Colaborador ${colaborador} não encontrado.`);
		else if (v.ativo === 'N' && (!atual || Number(atual.colaborador_id) !== colaborador)) problemas.push(`O colaborador ${v.nome} está inativo.`);
	}

	// Onde: tarefa (projeto e atividade vêm dela) ou projeto + atividade opcional
	let tarefaId = tem('tarefa_id') ? Number(body.tarefa_id) || null : base.tarefa_id || null;
	let projetoId = tem('projeto_id') ? Number(body.projeto_id) || 0 : Number(base.projeto_id) || 0;
	let atividadeId = tem('atividade_id') ? Number(body.atividade_id) || null : base.atividade_id || null;
	if (tarefaId) {
		const [t] = await consultar(`SELECT ID id, PROJETO_ID projeto_id, ATIVIDADE_ID atividade_id, TIPO tipo, SITUACAO situacao, TITULO titulo
			FROM ${PUB()}.projeto_tarefa WHERE ID = :tarefaId`, { tarefaId });
		if (!t) problemas.push(`Tarefa ${tarefaId} não encontrada.`);
		else if (!t.projeto_id) problemas.push(`A tarefa "${t.titulo}" é de uma oportunidade do CRM: não recebe lançamento de horas.`);
		else {
			projetoId = Number(t.projeto_id);
			atividadeId = t.atividade_id ? Number(t.atividade_id) : null;
			if (t.tipo === 'M') problemas.push(`"${t.titulo}" é um marco: marcos não têm horas. Lance na tarefa que leva ao marco.`);
			if (t.situacao === 'X' && (!atual || Number(atual.tarefa_id) !== tarefaId)) problemas.push(`A tarefa "${t.titulo}" está cancelada.`);
			const [filha] = await consultar(`SELECT 1 tem FROM ${PUB()}.projeto_tarefa WHERE PAI_ID = :tarefaId LIMIT 1`, { tarefaId });
			if (filha && (!atual || Number(atual.tarefa_id) !== tarefaId)) problemas.push(`A tarefa "${t.titulo}" tem subtarefas: lance as horas na subtarefa em que trabalhou (a tarefa-mãe soma as horas das subtarefas).`);
		}
	}
	if (!projetoId) problemas.push('Informe a tarefa ou o projeto.');
	else {
		const [p] = await consultar(`SELECT ID_PROJETO id, TRIM(DESCRICAO) nome, ATIVO ativo FROM ${PUB()}.projeto WHERE ID_PROJETO = :projetoId`, { projetoId });
		if (!p) problemas.push(`Projeto ${projetoId} não encontrado.`);
		else {
			if (p.ativo === 'N' && (!atual || Number(atual.projeto_id) !== projetoId)) problemas.push(`O projeto "${p.nome}" está inativo.`);
			if (!(await T.projetoVisivel({ eu: ac.eu, todos: ac.todosProjetos }, projetoId))) problemas.push(`Você não participa do projeto "${p.nome}". Para lançar horas nele, peça para ser incluído como interessado no projeto ou em uma tarefa.`);
			if (atividadeId && !tarefaId) {
				const [x] = await consultar(`SELECT 1 ok FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :atividadeId AND LIG_ID_PROJETO = :projetoId`, { atividadeId, projetoId });
				if (!x) problemas.push(`A atividade ${atividadeId} não é do projeto "${p.nome}".`);
			}
		}
	}

	// Data e horário
	const data = tem('data') ? dataValida(body.data) : base.data;
	if (!data) problemas.push('Informe uma data válida.');
	else if (data > hoje()) problemas.push('A data não pode ser futura.');
	const inicio = tem('inicio') ? hora(body.inicio) : hora(base.inicio);
	const fim = tem('fim') ? hora(body.fim) : hora(base.fim);
	let minutos = null;
	if (Number.isNaN(inicio) || Number.isNaN(fim)) problemas.push('Horário inválido: use hh:mm (ex.: 08:30).');
	else if ((inicio === null) !== (fim === null)) problemas.push('Informe o início e o fim, ou só a duração.');
	else if (inicio !== null) {
		if (fim <= inicio) problemas.push('O fim precisa ser depois do início (lançamentos que passam da meia-noite: lance em dois dias).');
		else minutos = fim - inicio;
		if (data === hoje() && fim > hora(agora().slice(11, 16))) problemas.push('O fim não pode ser depois da hora atual.');
	} else {
		const d = tem('minutos') || tem('duracao') || tem('horas') ? duracao(body) : n(base.minutos) || null;
		if (Number.isNaN(d)) problemas.push('Duração inválida: use horas e minutos (ex.: 1:30 ou 1,5).');
		else minutos = d;
	}
	if (minutos !== null && !Number.isNaN(minutos)) {
		if (minutos <= 0) problemas.push('Informe uma duração maior que zero.');
		else if (minutos > MAX_MINUTOS_DIA) problemas.push('A duração não pode passar de 24 horas.');
	} else if (minutos === null && !problemas.some((p) => /Duração|Horário|início e o fim/.test(p))) problemas.push('Informe a duração ou o início e o fim.');

	const descricao = tem('descricao') ? String(body.descricao ?? '').trim() : String(base.descricao || '');
	if (descricao.length > MAX_DESCRICAO) problemas.push(`O que foi feito: no máximo ${MAX_DESCRICAO} caracteres.`);
	const faturavel = tem('faturavel') ? (body.faturavel === 'N' || body.faturavel === false ? 'N' : 'S') : base.faturavel || 'S';

	// Mês fechado (o novo e, na alteração, o antigo)
	if (data) {
		const meses = [mesDe(data), ...(atual ? [mesDe(atual.data)] : [])];
		const fechados = await mesesFechados(meses);
		for (const m of fechados) problemas.push(avisoFechado(m));
	}

	// Sobreposição e limite do dia (do colaborador, em todos os projetos)
	if (!problemas.length && colaborador && data && minutos > 0) {
		const outros = await consultar(`SELECT a.ID id, TIME_FORMAT(a.INICIO, '%H:%i') inicio, TIME_FORMAT(a.FIM, '%H:%i') fim, a.MINUTOS minutos,
			${F.NOME.projeto()} nome_projeto, ${F.NOME.tarefa()} nome_tarefa
			FROM ${PUB()}.projeto_apontamento a WHERE a.COLABORADOR_ID = :colaborador AND a.DATA = :data AND a.SITUACAO <> 'R'${atual ? ' AND a.ID <> :id' : ''}`,
		{ colaborador, data, id: atual ? atual.id : 0 });
		if (inicio !== null) {
			for (const o of outros) {
				if (o.inicio && hora(o.inicio) < fim && hora(o.fim) > inicio) {
					problemas.push(`Horário sobreposto com o lançamento ${o.id} (${o.inicio} às ${o.fim}, ${o.nome_tarefa || o.nome_projeto || ''}). Ajuste o início ou o fim.`);
				}
			}
		}
		const soma = outros.reduce((s, o) => s + n(o.minutos), 0) + minutos;
		if (par.limiteMinutos > 0 && soma > par.limiteMinutos) {
			problemas.push(`Passa do máximo de ${horasTexto(par.limiteMinutos)} por dia: ${dataBr(data)} já tem ${horasTexto(soma - minutos)} lançadas para esta pessoa (com este lançamento, ${horasTexto(soma)}).`);
		}
	}

	return {
		problemas,
		dados: {
			PROJETO_ID: projetoId, ATIVIDADE_ID: atividadeId, TAREFA_ID: tarefaId, COLABORADOR_ID: colaborador, DATA: data,
			INICIO: inicio === null || Number.isNaN(inicio) ? null : `${horaTexto(inicio)}:00`, FIM: fim === null || Number.isNaN(fim) ? null : `${horaTexto(fim)}:00`,
			MINUTOS: minutos, DESCRICAO: descricao, FATURAVEL: faturavel, ORIGEM: atual ? atual.origem : origem,
		},
	};
}

/** Registro do log no formato da tela. */
const paraLog = (a) => (a ? {
	colaborador: a.nome_colaborador ? `${a.colaborador_id} - ${a.nome_colaborador}` : String(a.colaborador_id || ''),
	data: dataBr(a.data), horario: a.inicio ? `${a.inicio} às ${a.fim}` : '', horas: horasTexto(a.minutos),
	projeto: a.nome_projeto ? `${a.projeto_id} - ${a.nome_projeto}` : String(a.projeto_id || ''),
	atividade: a.atividade_id ? `${a.atividade_id} - ${a.nome_atividade || ''}` : '', tarefa: a.tarefa_id ? `${a.tarefa_id} - ${a.nome_tarefa || ''}` : '',
	descricao: a.descricao || '', faturavel: a.faturavel === 'N' ? 'Não' : 'Sim', situacao: SITUACAO_NOME[a.situacao] || a.situacao,
	motivo_rejeicao: a.motivo_rejeicao || '', origem: ORIGEM_NOME[a.origem] || a.origem,
	custo_hora: a.custo_hora === null || a.custo_hora === undefined ? '' : Number(a.custo_hora).toLocaleString('pt-BR', { minimumFractionDigits: 2 }),
} : null);
const descricaoLog = (a) => `${a.nome_colaborador || a.colaborador_id}, ${dataBr(a.data)}, ${horasTexto(a.minutos)}`;

async function inserir(req, dados, transaction) {
	const custo = await custoVigente(dados.COLABORADOR_ID, dados.DATA, transaction);
	const [id] = await executar(`INSERT INTO ${PUB()}.projeto_apontamento (PROJETO_ID, ATIVIDADE_ID, TAREFA_ID, COLABORADOR_ID, DATA, INICIO, FIM, MINUTOS,
		DESCRICAO, FATURAVEL, CUSTO_HORA, ORIGEM, SITUACAO, USUARIO_ID, DATA_CADASTRO)
		VALUES (:PROJETO_ID, :ATIVIDADE_ID, :TAREFA_ID, :COLABORADOR_ID, :DATA, :INICIO, :FIM, :MINUTOS, :DESCRICAO, :FATURAVEL, :custo, :ORIGEM, 'L', :usuario, :agora)`,
	{ ...dados, custo, usuario: Number(req.userId) || 0, agora: agora() }, transaction, QueryTypes.INSERT);
	return id;
}

/** A tarefa sem início real passa a ter (a primeira hora lançada nela marca o início). */
async function marcarInicioDaTarefa(tarefaId, data) {
	if (!tarefaId) return;
	await executar(`UPDATE ${PUB()}.projeto_tarefa SET INICIO_REAL = :data WHERE ID = :tarefaId AND INICIO_REAL IS NULL AND TIPO = 'T'`, { tarefaId, data });
}

/** POST /projeto_apontamento */
module.exports.create = async function (req, res) {
	try {
		const ac = await acesso(req);
		if (!ac.proprias && !ac.outros) return semPermissao(res, 'lançar horas nos projetos', PERMISSAO.proprias);
		const par = await parametros();
		const origem = req.body.origem === 'A' ? 'A' : 'M';
		const { problemas, dados } = await montar(req.body || {}, null, ac, par, { origem });
		if (problemas.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${problemas.join('<br>')}`, erros: problemas });
		const id = await inserir(req, dados);
		await marcarInicioDaTarefa(dados.TAREFA_ID, dados.DATA);
		const novo = await carregar(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(novo), descricao: descricaoLog(novo) });
		res.status(201).json({ message: 'Horas lançadas.', data: semCusto({ ...novo, ...direitosDe(novo, ac, par, new Set()) }, ac) });
	} catch (erro) {
		console.error('Erro ao lançar as horas:', erro);
		res.status(500).json({ message: 'Erro ao lançar as horas. Nada foi gravado.' });
	}
};

/** PUT /projeto_apontamento/:id */
module.exports.update = async function (req, res) {
	try {
		const ac = await acesso(req);
		if (!ac.proprias && !ac.outros) return semPermissao(res, 'alterar horas lançadas', PERMISSAO.proprias);
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await apontamentoVisivel(codigo, ac);
		if (!atual) return naoEncontrado(res, req.params.id);
		const par = await parametros();
		const d = direitosDe(atual, ac, par, await mesesFechados([mesDe(atual.data)]));
		if (d.mes_fechado) return res.status(422).json({ message: avisoFechado(mesDe(atual.data)), erros: [avisoFechado(mesDe(atual.data))] });
		if (atual.situacao === 'A') return res.status(409).json({ message: 'Hora aprovada não pode ser alterada. Quem aprovou (ou outra pessoa com a permissão Aprovar, 1046.03) pode voltá-la para "lançado" antes.' });
		if (!d.pode_alterar) return semPermissao(res, 'alterar as horas de outras pessoas', PERMISSAO.outros);
		const { problemas, dados } = await montar(req.body || {}, atual, ac, par);
		if (problemas.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${problemas.join('<br>')}`, erros: problemas });
		// Custo/hora: refeito se a data ou o colaborador mudaram; rejeitada corrigida volta para lançado
		const mudouBase = dados.DATA !== atual.data || Number(dados.COLABORADOR_ID) !== Number(atual.colaborador_id);
		const custo = mudouBase ? await custoVigente(dados.COLABORADOR_ID, dados.DATA) : atual.custo_hora;
		await executar(`UPDATE ${PUB()}.projeto_apontamento SET PROJETO_ID = :PROJETO_ID, ATIVIDADE_ID = :ATIVIDADE_ID, TAREFA_ID = :TAREFA_ID,
			COLABORADOR_ID = :COLABORADOR_ID, DATA = :DATA, INICIO = :INICIO, FIM = :FIM, MINUTOS = :MINUTOS, DESCRICAO = :DESCRICAO,
			FATURAVEL = :FATURAVEL, CUSTO_HORA = :custo, SITUACAO = 'L', MOTIVO_REJEICAO = NULL,
			APROVADOR_ID = NULL, DATA_APROVACAO = NULL,
			ALTERADO_POR = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`,
		{ ...dados, custo, usuario: Number(req.userId) || 0, agora: agora(), id: codigo });
		await marcarInicioDaTarefa(dados.TAREFA_ID, dados.DATA);
		const novo = await carregar(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: paraLog(novo), descricao: descricaoLog(novo) });
		res.json({ message: 'Horas alteradas.', data: semCusto({ ...novo, ...direitosDe(novo, ac, par, new Set()) }, ac) });
	} catch (erro) {
		console.error('Erro ao alterar as horas:', erro);
		res.status(500).json({ message: 'Erro ao alterar as horas. Nada foi gravado.' });
	}
};

/** DELETE /projeto_apontamento/:id ou /projeto_apontamento?ids=1,2,3 — tudo ou nada. */
module.exports.delete = async function (req, res) {
	try {
		const ac = await acesso(req);
		if (!ac.proprias && !ac.outros) return semPermissao(res, 'excluir horas lançadas', PERMISSAO.proprias);
		const ids = [...new Set(String(req.params.id || req.query.ids || req.body?.ids || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))].slice(0, 500);
		if (!ids.length) return res.status(422).json({ message: 'Informe os lançamentos a excluir.' });
		const par = await parametros();
		const lista = [];
		const problemas = [];
		for (const id of ids) {
			const a = await apontamentoVisivel(id, ac);
			if (!a) { problemas.push(`Lançamento ${id}: não encontrado ou de um projeto de que você não participa.`); continue; }
			const d = direitosDe(a, ac, par, await mesesFechados([mesDe(a.data)]));
			if (d.mes_fechado) problemas.push(`Lançamento ${id} (${dataBr(a.data)}): mês fechado.`);
			else if (a.situacao === 'A') problemas.push(`Lançamento ${id} (${dataBr(a.data)}, ${a.nome_colaborador}): aprovado — volte para "lançado" antes de excluir.`);
			else if (!d.pode_excluir) problemas.push(`Lançamento ${id} (${dataBr(a.data)}, ${a.nome_colaborador}): de outra pessoa (exige a permissão Lançar para outros, 1046.02).`);
			lista.push(a);
		}
		if (problemas.length) return res.status(409).json({ message: `Nenhum lançamento foi excluído:<br>${problemas.join('<br>')}`, erros: problemas });
		await executar(`DELETE FROM ${PUB()}.projeto_apontamento WHERE ID IN (:ids)`, { ids });
		await auditoria.registrarLote(req, lista.map((a) => ({ ...LOG, registroId: a.id, acao: 'E', antes: paraLog(a), descricao: descricaoLog(a) })));
		res.json({ message: ids.length === 1 ? 'Lançamento excluído.' : `${ids.length} lançamentos excluídos.`, excluidos: ids.length });
	} catch (erro) {
		console.error('Erro ao excluir horas:', erro);
		res.status(500).json({ message: 'Erro ao excluir as horas. Nada foi excluído.' });
	}
};

// ------------------------------------------------------------------------------------------------
// Aprovação
// ------------------------------------------------------------------------------------------------

/** POST /projeto_apontamento/aprovacao { ids, acao: aprovar | rejeitar | voltar, motivo } — tudo ou nada. */
module.exports.aprovacao = async function (req, res) {
	try {
		const ac = await acesso(req);
		if (!ac.aprovar) return semPermissao(res, 'aprovar ou rejeitar horas', PERMISSAO.aprovar);
		const acao = String(req.body?.acao || '');
		if (!['aprovar', 'rejeitar', 'voltar'].includes(acao)) return res.status(422).json({ message: 'Ação inválida.' });
		const motivo = String(req.body?.motivo || '').trim();
		if (acao === 'rejeitar' && !motivo) return res.status(422).json({ message: 'Informe o motivo da rejeição (o colaborador recebe o aviso com ele).', erros: ['Informe o motivo da rejeição.'] });
		if (motivo.length > 500) return res.status(422).json({ message: 'Motivo: no máximo 500 caracteres.' });
		const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : String(req.body?.ids || '').split(',')).map((v) => Number(v) || 0).filter(Boolean))].slice(0, 500);
		if (!ids.length) return res.status(422).json({ message: 'Selecione os lançamentos.' });
		const par = await parametros();
		const lista = [];
		const problemas = [];
		for (const id of ids) {
			const a = await apontamentoVisivel(id, ac);
			if (!a) { problemas.push(`Lançamento ${id}: não encontrado ou de um projeto de que você não participa.`); continue; }
			const d = direitosDe(a, ac, par, await mesesFechados([mesDe(a.data)]));
			const rot = `Lançamento ${id} (${dataBr(a.data)}, ${a.nome_colaborador})`;
			if (d.mes_fechado) problemas.push(`${rot}: mês fechado.`);
			else if (acao !== 'voltar' && Number(a.colaborador_id) === ac.eu && !ac.supervisor) problemas.push(`${rot}: são suas horas — outra pessoa com a permissão Aprovar precisa ${acao === 'aprovar' ? 'aprovar' : 'rejeitar'}.`);
			else if (acao === 'aprovar' && a.situacao === 'A') problemas.push(`${rot}: já está aprovado.`);
			else if (acao === 'rejeitar' && a.situacao === 'R') problemas.push(`${rot}: já está rejeitado.`);
			else if (acao === 'voltar' && a.situacao === 'L') problemas.push(`${rot}: já está lançado.`);
			lista.push(a);
		}
		if (problemas.length) return res.status(409).json({ message: `Nenhum lançamento foi alterado:<br>${problemas.join('<br>')}`, erros: problemas });
		const situacao = { aprovar: 'A', rejeitar: 'R', voltar: 'L' }[acao];
		await executar(`UPDATE ${PUB()}.projeto_apontamento SET SITUACAO = :situacao, MOTIVO_REJEICAO = :motivo,
			APROVADOR_ID = :aprovador, DATA_APROVACAO = :quando, ALTERADO_POR = :usuario, DATA_ALTERACAO = :agora WHERE ID IN (:ids)`, {
			situacao, motivo: acao === 'rejeitar' ? motivo : null, aprovador: acao === 'voltar' ? null : ac.eu,
			quando: acao === 'voltar' ? null : agora(), usuario: ac.eu, agora: agora(), ids,
		});
		const depois = await Promise.all(lista.map((a) => carregar(a.id)));
		await auditoria.registrarLote(req, lista.map((a, i) => ({ ...LOG, registroId: a.id, acao: 'A', antes: paraLog(a), depois: paraLog(depois[i]), descricao: descricaoLog(a) })));
		if (acao === 'rejeitar') {
			// Um aviso por colaborador, com os lançamentos rejeitados dele
			const porPessoa = new Map();
			for (const a of lista) {
				if (Number(a.colaborador_id) === ac.eu) continue;
				if (!porPessoa.has(a.colaborador_id)) porPessoa.set(a.colaborador_id, []);
				porPessoa.get(a.colaborador_id).push(a);
			}
			for (const [colaborador, itens] of porPessoa) {
				try {
					await notificacao.criar(Number(colaborador), {
						tipo: 'TAREFA', titulo: `Horas rejeitadas: ${itens.length === 1 ? `${dataBr(itens[0].data)}, ${horasTexto(itens[0].minutos)}` : `${itens.length} lançamentos`}`.slice(0, 150),
						mensagem: `${motivo}\n${itens.map((a) => `${dataBr(a.data)} ${horasTexto(a.minutos)} - ${a.nome_tarefa || a.nome_projeto || ''}`).join('\n')}`.slice(0, 1000),
						link: 'project/timesheet?situacao=R&eu=1', registroTabela: 'projeto_apontamento', registroId: itens[0].id,
					});
				} catch (erro) {
					console.error('Aviso de horas rejeitadas não enviado:', erro && erro.message);
				}
			}
		}
		const nomes = { aprovar: 'aprovado', rejeitar: 'rejeitado', voltar: 'voltou para lançado' };
		res.json({ message: ids.length === 1 ? `Lançamento ${nomes[acao]}.` : `${ids.length} lançamentos: ${nomes[acao].replace('voltou', 'voltaram').replace(/o$/, 'os')}.`, alterados: ids.length });
	} catch (erro) {
		console.error('Erro na aprovação das horas:', erro);
		res.status(500).json({ message: 'Erro ao gravar a aprovação. Nada foi alterado.' });
	}
};

// ------------------------------------------------------------------------------------------------
// Cronômetro (um por colaborador, do próprio usuário)
// ------------------------------------------------------------------------------------------------

/** Segundos entre um horário 'AAAA-MM-DD hh:mm:ss' de São Paulo e agora. */
const segundosDesde = (quando) => Math.max(Math.floor((Date.parse(`${agora().replace(' ', 'T')}Z`) - Date.parse(`${String(quando).replace(' ', 'T')}Z`)) / 1000), 0);

async function cronometroDe(colaborador) {
	const [c] = await consultar(`SELECT c.COLABORADOR_ID colaborador_id, c.PROJETO_ID projeto_id, c.ATIVIDADE_ID atividade_id, c.TAREFA_ID tarefa_id,
		c.DESCRICAO descricao, DATE_FORMAT(c.INICIADO_EM, '%Y-%m-%d %H:%i:%s') iniciado_em, DATE_FORMAT(c.RETOMADO_EM, '%Y-%m-%d %H:%i:%s') retomado_em,
		c.SEGUNDOS_ACUMULADOS acumulados, c.PAUSAS pausas,
		(SELECT TRIM(p.DESCRICAO) FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = c.PROJETO_ID) nome_projeto,
		(SELECT TRIM(t.TITULO) FROM ${PUB()}.projeto_tarefa t WHERE t.ID = c.TAREFA_ID) nome_tarefa,
		(SELECT TRIM(x.DESCRICAO) FROM ${PUB()}.projeto_atividades x WHERE x.ID_ATIVIDADE = c.ATIVIDADE_ID) nome_atividade
		FROM ${PUB()}.projeto_cronometro c WHERE c.COLABORADOR_ID = :colaborador`, { colaborador });
	if (!c) return null;
	// Horários gravados na hora de São Paulo pela API (o banco pode estar em UTC); SEGUNDOS_ACUMULADOS = trechos antes das pausas
	const segundos = n(c.acumulados) + (c.retomado_em ? segundosDesde(c.retomado_em) : 0);
	return { ...c, acumulados: n(c.acumulados), pausado: !c.retomado_em, segundos, minutos: Math.floor(segundos / 60) };
}

/** GET /projeto_apontamento/cronometro */
module.exports.cronometro = async function (req, res) {
	try {
		res.json({ data: await cronometroDe(Number(req.userId) || 0) });
	} catch (erro) {
		console.error('Erro ao ler o cronômetro:', erro);
		res.status(500).json({ message: 'Erro ao ler o cronômetro.' });
	}
};

/** POST /projeto_apontamento/cronometro { tarefa_id | projeto_id + atividade_id, descricao } — inicia. */
module.exports.iniciarCronometro = async function (req, res) {
	try {
		const ac = await acesso(req);
		if (!ac.proprias) return semPermissao(res, 'lançar as próprias horas', PERMISSAO.proprias);
		const atual = await cronometroDe(ac.eu);
		if (atual) return res.status(409).json({ message: `Você já tem um cronômetro ${atual.pausado ? 'pausado' : 'em andamento'} (${atual.nome_tarefa || atual.nome_projeto}, ${horasTexto(atual.minutos)}). Pare ou descarte esse antes de iniciar outro.`, data: atual });
		// Confere onde (mesmas regras do lançamento, com duração de 1 minuto hoje só para validar)
		const par = await parametros();
		const { problemas, dados } = await montar({ ...req.body, colaborador_id: ac.eu, data: hoje(), minutos: 1, inicio: '', fim: '' }, null, ac, { ...par, limiteMinutos: 0 });
		if (problemas.length) return res.status(422).json({ message: `Não foi possível iniciar:<br>${problemas.join('<br>')}`, erros: problemas });
		await executar(`INSERT INTO ${PUB()}.projeto_cronometro (COLABORADOR_ID, PROJETO_ID, ATIVIDADE_ID, TAREFA_ID, DESCRICAO, INICIADO_EM, RETOMADO_EM, SEGUNDOS_ACUMULADOS, PAUSAS)
			VALUES (:eu, :PROJETO_ID, :ATIVIDADE_ID, :TAREFA_ID, :DESCRICAO, :agora, :agora, 0, 0)`, { ...dados, eu: ac.eu, agora: agora() }, undefined, QueryTypes.INSERT);
		await marcarInicioDaTarefa(dados.TAREFA_ID, hoje());
		res.status(201).json({ message: 'Cronômetro iniciado.', data: await cronometroDe(ac.eu) });
	} catch (erro) {
		console.error('Erro ao iniciar o cronômetro:', erro);
		res.status(500).json({ message: 'Erro ao iniciar o cronômetro.' });
	}
};

/** POST /projeto_apontamento/cronometro/pausar e /retomar */
module.exports.pausarCronometro = async function (req, res) {
	try {
		const eu = Number(req.userId) || 0;
		const c = await cronometroDe(eu);
		if (!c) return res.status(404).json({ message: 'Você não tem cronômetro em andamento.' });
		const pausar = req.params.acao === 'pausar';
		if (pausar && c.pausado) return res.json({ message: 'O cronômetro já está pausado.', data: c });
		if (!pausar && !c.pausado) return res.json({ message: 'O cronômetro já está em andamento.', data: c });
		if (pausar) {
			await executar(`UPDATE ${PUB()}.projeto_cronometro SET SEGUNDOS_ACUMULADOS = :acumulados,
				RETOMADO_EM = NULL, PAUSAS = PAUSAS + 1 WHERE COLABORADOR_ID = :eu`, { eu, acumulados: c.segundos });
		} else {
			await executar(`UPDATE ${PUB()}.projeto_cronometro SET RETOMADO_EM = :agora WHERE COLABORADOR_ID = :eu`, { eu, agora: agora() });
		}
		res.json({ message: pausar ? 'Cronômetro pausado.' : 'Cronômetro retomado.', data: await cronometroDe(eu) });
	} catch (erro) {
		console.error('Erro ao pausar/retomar o cronômetro:', erro);
		res.status(500).json({ message: 'Erro ao atualizar o cronômetro.' });
	}
};

/** POST /projeto_apontamento/cronometro/parar { descricao, faturavel } — grava o apontamento e encerra. */
module.exports.pararCronometro = async function (req, res) {
	try {
		const ac = await acesso(req);
		const c = await cronometroDe(ac.eu);
		if (!c) return res.status(404).json({ message: 'Você não tem cronômetro em andamento.' });
		const minutos = Math.max(Math.round(c.segundos / 60), 0);
		if (minutos < 1) return res.status(422).json({ message: 'O cronômetro tem menos de 1 minuto. Descarte-o ou continue trabalhando.', erros: ['Menos de 1 minuto.'] });
		const par = await parametros();
		const dia = c.iniciado_em.slice(0, 10);
		// Sem pausa e no mesmo dia: grava com o horário (início e fim); senão, só a duração, no dia em que começou
		const fimTexto = agora();
		const semPausa = !c.pausas && fimTexto.slice(0, 10) === dia && minutos <= MAX_MINUTOS_DIA;
		const inicioMin = hora(c.iniciado_em.slice(11, 16));
		const corpo = {
			colaborador_id: ac.eu, tarefa_id: c.tarefa_id, projeto_id: c.projeto_id, atividade_id: c.atividade_id, data: dia,
			descricao: req.body?.descricao !== undefined ? req.body.descricao : c.descricao, faturavel: req.body?.faturavel,
			...(semPausa && inicioMin + minutos < MAX_MINUTOS_DIA ? { inicio: horaTexto(inicioMin), fim: horaTexto(inicioMin + minutos) } : { inicio: '', fim: '', minutos: Math.min(minutos, MAX_MINUTOS_DIA) }),
		};
		if (corpo.faturavel === undefined) delete corpo.faturavel;
		const { problemas, dados } = await montar(corpo, null, ac, par, { origem: 'C' });
		if (problemas.length) return res.status(422).json({ message: `O cronômetro continua: corrija antes de gravar.<br>${problemas.join('<br>')}`, erros: problemas, data: c });
		const id = await inserir(req, dados);
		await executar(`DELETE FROM ${PUB()}.projeto_cronometro WHERE COLABORADOR_ID = :eu`, { eu: ac.eu });
		const novo = await carregar(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(novo), descricao: descricaoLog(novo) });
		res.status(201).json({ message: `${horasTexto(novo.minutos)} lançadas.`, data: semCusto(novo, ac) });
	} catch (erro) {
		console.error('Erro ao parar o cronômetro:', erro);
		res.status(500).json({ message: 'Erro ao gravar as horas do cronômetro. O cronômetro continua.' });
	}
};

/** DELETE /projeto_apontamento/cronometro — descarta sem lançar. */
module.exports.descartarCronometro = async function (req, res) {
	try {
		const eu = Number(req.userId) || 0;
		await executar(`DELETE FROM ${PUB()}.projeto_cronometro WHERE COLABORADOR_ID = :eu`, { eu });
		res.json({ message: 'Cronômetro descartado.' });
	} catch (erro) {
		console.error('Erro ao descartar o cronômetro:', erro);
		res.status(500).json({ message: 'Erro ao descartar o cronômetro.' });
	}
};

// ------------------------------------------------------------------------------------------------
// Semana (timesheet): linhas = tarefa (ou projeto/atividade) × 7 dias
// ------------------------------------------------------------------------------------------------

const segundaDe = (data) => {
	const d = new Date(`${data}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
	return d.toISOString().slice(0, 10);
};
const somarDias = (data, dias) => {
	const d = new Date(`${data}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + dias);
	return d.toISOString().slice(0, 10);
};
const chaveLinha = (l) => `${n(l.projeto_id)}-${n(l.atividade_id)}-${n(l.tarefa_id)}`;

/** GET /projeto_apontamento/semana?inicio=AAAA-MM-DD&colaborador_id= */
module.exports.semana = async function (req, res) {
	try {
		const ac = await acesso(req);
		if (!ac.proprias && !ac.verTodos) return semPermissao(res, 'consultar o apontamento de horas', PERMISSAO.proprias);
		const colaborador = Number(req.query.colaborador_id) || ac.eu;
		if (colaborador !== ac.eu && !ac.verTodos) return semPermissao(res, 'ver as horas de outras pessoas', PERMISSAO.outros);
		const inicio = segundaDe(dataValida(req.query.inicio) || hoje());
		const dias = Array.from({ length: 7 }, (_, i) => somarDias(inicio, i));
		const par = await parametros();
		const lancamentos = await consultar(`SELECT ${SELECT_BASE()} FROM ${PUB()}.projeto_apontamento a
			WHERE a.COLABORADOR_ID = :colaborador AND a.DATA BETWEEN :ini AND :fim ORDER BY a.DATA, a.INICIO, a.ID`, { colaborador, ini: dias[0], fim: dias[6] });
		// Tarefas abertas em que a pessoa é responsável ou auxiliar (sugestões de linha), sem as mães e os marcos
		const sugestoes = await consultar(`SELECT t.ID tarefa_id, t.PROJETO_ID projeto_id, t.ATIVIDADE_ID atividade_id, TRIM(t.TITULO) nome_tarefa,
			(SELECT TRIM(p.DESCRICAO) FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = t.PROJETO_ID) nome_projeto,
			(SELECT TRIM(x.DESCRICAO) FROM ${PUB()}.projeto_atividades x WHERE x.ID_ATIVIDADE = t.ATIVIDADE_ID) nome_atividade
			FROM ${PUB()}.projeto_tarefa t
			WHERE t.TIPO = 'T' AND t.SITUACAO IN ('A','E','I','R') AND NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa f WHERE f.PAI_ID = t.ID)
				AND t.PROJETO_ID IS NOT NULL
				AND (t.RESPONSAVEL_ID = :colaborador OR EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa_pessoa pp WHERE pp.TAREFA_ID = t.ID AND pp.COLABORADOR_ID = :colaborador AND pp.PAPEL = 'A'))
			ORDER BY nome_projeto, t.FIM_PREVISTO IS NULL, t.FIM_PREVISTO, t.ID LIMIT 50`, { colaborador });
		const linhas = new Map();
		for (const l of lancamentos) {
			const k = chaveLinha(l);
			if (!linhas.has(k)) {
				linhas.set(k, { chave: k, projeto_id: l.projeto_id, atividade_id: l.atividade_id, tarefa_id: l.tarefa_id, nome_projeto: l.nome_projeto, nome_atividade: l.nome_atividade, nome_tarefa: l.nome_tarefa, dias: {} });
			}
			const dia = linhas.get(k).dias[l.data] || (linhas.get(k).dias[l.data] = { total: 0, semana: 0, semana_id: null, semana_situacao: null, outros: 0, lancamentos: 0 });
			if (l.situacao === 'R') { dia.rejeitados = (dia.rejeitados || 0) + 1; }
			else dia.total += n(l.minutos);
			dia.lancamentos++;
			// A célula edita o lançamento "da semana" (origem S, sem horário); os demais ficam somados à parte
			if (l.origem === 'S' && !l.inicio && !dia.semana_id) {
				dia.semana = n(l.minutos); dia.semana_id = l.id; dia.semana_situacao = l.situacao;
			} else if (l.situacao !== 'R') dia.outros += n(l.minutos);
		}
		const fechados = await mesesFechados([...new Set(dias.map(mesDe))]);
		res.json({
			colaborador_id: colaborador, inicio, dias,
			dias_fechados: dias.filter((d) => fechados.has(mesDe(d)) || d > hoje()),
			meses_fechados: [...fechados], limite_minutos_dia: par.limiteMinutos, aprovacao: par.aprovacao,
			pode_gravar: colaborador === ac.eu ? ac.proprias || ac.outros : ac.outros,
			linhas: [...linhas.values()],
			sugestoes: sugestoes.map((s) => ({ ...s, chave: chaveLinha(s) })),
			cronometro: colaborador === ac.eu ? await cronometroDe(ac.eu) : null,
		});
	} catch (erro) {
		console.error('Erro ao montar a semana de horas:', erro);
		res.status(500).json({ message: 'Erro ao carregar a semana.' });
	}
};

/**
 * PUT /projeto_apontamento/semana { colaborador_id, celulas: [{ projeto_id, atividade_id, tarefa_id, data, minutos }] }
 * Cada célula define os minutos do lançamento "da semana" (origem S, sem horário) daquela linha e dia: 0 exclui,
 * > 0 inclui ou altera. Tudo ou nada: qualquer problema devolve 422 com a lista e nada é gravado.
 */
module.exports.gravarSemana = async function (req, res) {
	const transaction = await db.transaction();
	try {
		const ac = await acesso(req);
		if (!ac.proprias && !ac.outros) { await transaction.rollback(); return semPermissao(res, 'lançar horas nos projetos', PERMISSAO.proprias); }
		const colaborador = Number(req.body?.colaborador_id) || ac.eu;
		if (colaborador !== ac.eu && !ac.outros) { await transaction.rollback(); return semPermissao(res, 'lançar horas para outras pessoas', PERMISSAO.outros); }
		const celulas = Array.isArray(req.body?.celulas) ? req.body.celulas.slice(0, 500) : [];
		if (!celulas.length) { await transaction.rollback(); return res.status(422).json({ message: 'Nenhuma alteração para gravar.' }); }
		const par = await parametros();
		const problemas = [];
		const feitos = [];
		// Primeiro as reduções e exclusões, para o limite do dia valer sobre o resultado final
		const ordenadas = [...celulas].sort((x, y) => n(x.minutos) - n(y.minutos));
		for (const c of ordenadas) {
			const data = dataValida(c.data);
			const rot = `${data ? dataBr(data) : 'data inválida'}`;
			const minutos = c.minutos === null || c.minutos === undefined || c.minutos === '' ? 0 : duracao(typeof c.minutos === 'number' ? { minutos: c.minutos } : { duracao: c.minutos });
			if (!data || Number.isNaN(minutos) || minutos < 0) { problemas.push(`${rot}: valor inválido.`); continue; }
			const onde = { projeto_id: n(c.projeto_id), atividade_id: n(c.atividade_id) || null, tarefa_id: n(c.tarefa_id) || null };
			const [existente] = await consultar(`SELECT ${SELECT_BASE()} FROM ${PUB()}.projeto_apontamento a
				WHERE a.COLABORADOR_ID = :colaborador AND a.DATA = :data AND a.ORIGEM = 'S' AND a.INICIO IS NULL
					AND a.PROJETO_ID = :projeto AND COALESCE(a.ATIVIDADE_ID, 0) = :atividade AND COALESCE(a.TAREFA_ID, 0) = :tarefa
				ORDER BY a.ID LIMIT 1`, { colaborador, data, projeto: onde.projeto_id, atividade: onde.atividade_id || 0, tarefa: onde.tarefa_id || 0 }, transaction);
			const onde2 = existente ? `${rot} (${existente.nome_tarefa || existente.nome_projeto})` : rot;
			if (existente && existente.situacao === 'A' && minutos !== n(existente.minutos)) { problemas.push(`${onde2}: horas aprovadas não mudam.`); continue; }
			if (!existente && !minutos) continue;
			if (existente && minutos === n(existente.minutos) && existente.situacao !== 'R') continue;
			if (existente && !minutos) {
				const fechados = await mesesFechados([mesDe(data)]);
				if (fechados.size) { problemas.push(`${onde2}: mês fechado.`); continue; }
				await executar(`DELETE FROM ${PUB()}.projeto_apontamento WHERE ID = :id`, { id: existente.id }, transaction);
				feitos.push({ acao: 'E', antes: existente });
				continue;
			}
			const { problemas: p, dados } = await montar({ colaborador_id: colaborador, ...onde, data, minutos, inicio: '', fim: '', ...(existente ? {} : { descricao: '' }) },
				existente || null, ac, par, { origem: 'S' });
			// montar() consulta fora da transação: as reduções já feitas nela ainda não aparecem; a soma é conferida de novo no fim
			const semLimite = p.filter((x) => !/Passa do máximo/.test(x));
			if (semLimite.length) { problemas.push(...semLimite.map((x) => `${onde2}: ${x}`)); continue; }
			if (existente) {
				await executar(`UPDATE ${PUB()}.projeto_apontamento SET MINUTOS = :MINUTOS, SITUACAO = 'L', MOTIVO_REJEICAO = NULL, APROVADOR_ID = NULL, DATA_APROVACAO = NULL, ALTERADO_POR = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`,
					{ MINUTOS: dados.MINUTOS, usuario: ac.eu, agora: agora(), id: existente.id }, transaction);
				feitos.push({ acao: 'A', antes: existente, id: existente.id });
			} else {
				const id = await inserir(req, dados, transaction);
				feitos.push({ acao: 'I', id });
			}
		}
		// Limite do dia sobre o resultado final
		if (!problemas.length && par.limiteMinutos > 0) {
			const datas = [...new Set(celulas.map((c) => dataValida(c.data)).filter(Boolean))];
			if (datas.length) {
				const somas = await consultar(`SELECT DATE_FORMAT(DATA, '%Y-%m-%d') data, SUM(MINUTOS) minutos FROM ${PUB()}.projeto_apontamento
					WHERE COLABORADOR_ID = :colaborador AND DATA IN (:datas) AND SITUACAO <> 'R' GROUP BY DATA`, { colaborador, datas }, transaction);
				for (const s of somas) if (n(s.minutos) > par.limiteMinutos) problemas.push(`${dataBr(s.data)}: ${horasTexto(s.minutos)} passa do máximo de ${horasTexto(par.limiteMinutos)} por dia.`);
			}
		}
		if (problemas.length) {
			await transaction.rollback();
			return res.status(422).json({ message: `Nada foi gravado. Corrija:<br>${problemas.join('<br>')}`, erros: problemas });
		}
		await transaction.commit();
		const logs = [];
		for (const f of feitos) {
			if (f.acao === 'E') logs.push({ ...LOG, registroId: f.antes.id, acao: 'E', antes: paraLog(f.antes), descricao: descricaoLog(f.antes) });
			else {
				const novo = await carregar(f.id);
				if (!novo) continue;
				await marcarInicioDaTarefa(novo.tarefa_id, novo.data);
				logs.push({ ...LOG, registroId: f.id, acao: f.acao, antes: f.antes ? paraLog(f.antes) : null, depois: paraLog(novo), descricao: descricaoLog(novo) });
			}
		}
		if (logs.length) await auditoria.registrarLote(req, logs);
		res.json({ message: feitos.length ? 'Semana gravada.' : 'Nenhuma alteração.', alterados: feitos.length });
	} catch (erro) {
		if (!transaction.finished) await transaction.rollback().catch(() => {});
		console.error('Erro ao gravar a semana de horas:', erro);
		res.status(500).json({ message: 'Erro ao gravar a semana. Nada foi gravado.' });
	}
};

// ------------------------------------------------------------------------------------------------
// Períodos (meses fechados)
// ------------------------------------------------------------------------------------------------

/** GET /projeto_apontamento/periodos — últimos 12 meses com as horas e se estão fechados. */
module.exports.periodos = async function (req, res) {
	try {
		const ac = await acesso(req);
		if (!ac.proprias && !ac.verTodos) return semPermissao(res, 'consultar o apontamento de horas', PERMISSAO.proprias);
		const meses = [];
		const d = new Date(`${hoje().slice(0, 7)}-15T12:00:00Z`);
		for (let i = 0; i < 12; i++) { meses.push(d.toISOString().slice(0, 7)); d.setUTCMonth(d.getUTCMonth() - 1); }
		const fechados = await consultar(`SELECT f.MES mes, DATE_FORMAT(f.DATA_FECHAMENTO, '%Y-%m-%d %H:%i') data_fechamento,
			(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = f.FECHADO_POR) fechado_por
			FROM ${PUB()}.projeto_periodo_fechado f ORDER BY f.MES DESC LIMIT 60`);
		const mapa = new Map(fechados.map((f) => [f.mes, f]));
		for (const f of fechados) if (!meses.includes(f.mes)) meses.push(f.mes);
		const horas = await consultar(`SELECT DATE_FORMAT(DATA, '%Y-%m') mes, SUM(IF(SITUACAO <> 'R', MINUTOS, 0)) minutos, SUM(IF(SITUACAO = 'L', 1, 0)) lancados, COUNT(*) quantidade
			FROM ${PUB()}.projeto_apontamento WHERE DATE_FORMAT(DATA, '%Y-%m') IN (:meses) GROUP BY DATE_FORMAT(DATA, '%Y-%m')`, { meses });
		const h = new Map(horas.map((l) => [l.mes, l]));
		const par = await parametros();
		res.json({
			aprovacao: par.aprovacao, pode_fechar: ac.reabrir,
			data: meses.sort().reverse().map((m) => ({
				mes: m, fechado: mapa.has(m), data_fechamento: mapa.get(m)?.data_fechamento || null, fechado_por: mapa.get(m)?.fechado_por || null,
				minutos: n(h.get(m)?.minutos), quantidade: n(h.get(m)?.quantidade), aguardando_aprovacao: par.aprovacao ? n(h.get(m)?.lancados) : 0,
			})),
		});
	} catch (erro) {
		console.error('Erro ao listar os períodos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os períodos.' });
	}
};

/** POST /projeto_apontamento/periodos { mes } fecha; DELETE /projeto_apontamento/periodos/:mes reabre (1046.05). */
module.exports.fecharPeriodo = async function (req, res) {
	try {
		const ac = await acesso(req);
		const fechar = req.method === 'POST';
		if (!ac.reabrir) return semPermissao(res, `${fechar ? 'fechar' : 'reabrir'} meses do apontamento de horas`, PERMISSAO.reabrir);
		const mes = String(fechar ? req.body?.mes : req.params.mes || '');
		if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return res.status(422).json({ message: 'Mês inválido (AAAA-MM).' });
		if (fechar) {
			if (mes > hoje().slice(0, 7)) return res.status(422).json({ message: 'Só é possível fechar o mês atual ou os anteriores.' });
			const par = await parametros();
			if (par.aprovacao) {
				const [p] = await consultar(`SELECT COUNT(*) qtd FROM ${PUB()}.projeto_apontamento WHERE DATE_FORMAT(DATA, '%Y-%m') = :mes AND SITUACAO = 'L'`, { mes });
				if (n(p.qtd)) return res.status(409).json({ message: `${mesBr(mes)} tem ${n(p.qtd)} lançamento(s) aguardando aprovação. Aprove ou rejeite antes de fechar o mês (filtro "Aguardando aprovação" na lista).` });
			}
			const [ja] = await consultar(`SELECT 1 ok FROM ${PUB()}.projeto_periodo_fechado WHERE MES = :mes`, { mes });
			if (ja) return res.status(409).json({ message: `${mesBr(mes)} já está fechado.` });
			await executar(`INSERT INTO ${PUB()}.projeto_periodo_fechado (MES, FECHADO_POR, DATA_FECHAMENTO) VALUES (:mes, :eu, :agora)`, { mes, eu: ac.eu, agora: agora() }, undefined, QueryTypes.INSERT);
		} else {
			const [ja] = await consultar(`SELECT 1 ok FROM ${PUB()}.projeto_periodo_fechado WHERE MES = :mes`, { mes });
			if (!ja) return res.status(409).json({ message: `${mesBr(mes)} não está fechado.` });
			await executar(`DELETE FROM ${PUB()}.projeto_periodo_fechado WHERE MES = :mes`, { mes });
		}
		await auditoria.registrar(req, {
			tabela: 'projeto_periodo_fechado', entidade: 'Período do apontamento de horas', registroId: mes, acao: fechar ? 'I' : 'E',
			[fechar ? 'depois' : 'antes']: { mes: mesBr(mes), situacao: 'Fechado' }, rotulos: { mes: 'Mês', situacao: 'Situação' }, descricao: mesBr(mes),
		});
		res.json({ message: `${mesBr(mes)} ${fechar ? 'fechado' : 'reaberto'}.` });
	} catch (erro) {
		console.error('Erro ao fechar/reabrir o período:', erro);
		res.status(500).json({ message: 'Erro ao gravar o período.' });
	}
};

// ------------------------------------------------------------------------------------------------
// Horas do projeto (painel e prévia do projeto)
// ------------------------------------------------------------------------------------------------

/**
 * Horas e custo de mão de obra de um projeto (decisão 12: calculados, sem gravar em ESFOR_REAL). `custo` só com
 * 1046.04. Horas previstas = soma das tarefas sem subtarefas (as canceladas e os marcos não entram).
 */
async function horasDoProjeto(req, projeto) {
	const ac = await acesso(req);
	const par = await parametros();
	const [h] = await consultar(`SELECT COALESCE(SUM(IF(a.SITUACAO <> 'R', a.MINUTOS, 0)), 0) minutos,
		COALESCE(SUM(IF(a.SITUACAO = 'A', a.MINUTOS, 0)), 0) aprovados, COALESCE(SUM(IF(a.SITUACAO = 'L', a.MINUTOS, 0)), 0) lancados,
		COALESCE(SUM(IF(a.SITUACAO <> 'R' AND a.FATURAVEL = 'S', a.MINUTOS, 0)), 0) faturaveis,
		COALESCE(SUM(IF(a.SITUACAO <> 'R', ROUND(a.MINUTOS / 60 * a.CUSTO_HORA, 2), 0)), 0) custo,
		COALESCE(SUM(IF(a.SITUACAO <> 'R' AND a.CUSTO_HORA IS NULL, a.MINUTOS, 0)), 0) sem_custo,
		COUNT(DISTINCT IF(a.SITUACAO <> 'R', a.COLABORADOR_ID, NULL)) pessoas
		FROM ${PUB()}.projeto_apontamento a WHERE a.PROJETO_ID = :projeto`, { projeto });
	const [p] = await consultar(`SELECT COALESCE(SUM(t.HORAS_PREVISTAS), 0) previstas FROM ${PUB()}.projeto_tarefa t
		WHERE t.PROJETO_ID = :projeto AND t.TIPO = 'T' AND t.SITUACAO <> 'X' AND NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa f WHERE f.PAI_ID = t.ID)`, { projeto });
	const horas = r2(n(h.minutos) / 60);
	const previstas = r2(p.previstas);
	return {
		previstas: previstas || null, apontadas: horas, aprovadas: r2(n(h.aprovados) / 60),
		aguardando_aprovacao: par.aprovacao ? r2(n(h.lancados) / 60) : null, faturaveis: r2(n(h.faturaveis) / 60),
		pessoas: n(h.pessoas), percentual: previstas > 0 ? Math.round((horas / previstas) * 1000) / 10 : null, aprovacao: par.aprovacao,
		custo: ac.custo ? { valor: r2(h.custo), horas_sem_custo: r2(n(h.sem_custo) / 60) } : {
			bloqueado: true, permissao: PERMISSAO.custo,
			mensagem: `Para ver o custo das horas, solicite a liberação no caminho: ${CAMINHO} &gt; Marcar Ver custo (${PERMISSAO.custo})`,
		},
	};
}

module.exports.horasDoProjeto = horasDoProjeto;

/** Seção "horas" do painel: por pessoa e por atividade/tarefa (sem as rejeitadas), no período quando houver. */
module.exports.horasDetalhe = async function (req, projeto, per) {
	const ac = await acesso(req);
	const repl = { projeto, ini: per ? per.ini : null, fim: per ? per.fim : null };
	const noPeriodo = per ? ' AND a.DATA BETWEEN :ini AND :fim' : '';
	const somas = `COALESCE(SUM(a.MINUTOS), 0) minutos, COALESCE(SUM(IF(a.SITUACAO = 'A', a.MINUTOS, 0)), 0) aprovados,
		COALESCE(SUM(IF(a.FATURAVEL = 'S', a.MINUTOS, 0)), 0) faturaveis, COALESCE(SUM(ROUND(a.MINUTOS / 60 * a.CUSTO_HORA, 2)), 0) custo,
		COALESCE(SUM(IF(a.CUSTO_HORA IS NULL, a.MINUTOS, 0)), 0) sem_custo, DATE_FORMAT(MAX(a.DATA), '%Y-%m-%d') ultimo`;
	const pessoas = await consultar(`SELECT a.COLABORADOR_ID codigo, ${F.NOME.colaborador()} nome, ${somas}
		FROM ${PUB()}.projeto_apontamento a WHERE a.PROJETO_ID = :projeto AND a.SITUACAO <> 'R'${noPeriodo}
		GROUP BY a.COLABORADOR_ID ORDER BY minutos DESC LIMIT 200`, repl);
	const onde = await consultar(`SELECT a.ATIVIDADE_ID atividade_id, ${F.NOME.atividade()} nome_atividade, a.TAREFA_ID tarefa_id, ${F.NOME.tarefa()} nome_tarefa,
		(SELECT t.HORAS_PREVISTAS FROM ${PUB()}.projeto_tarefa t WHERE t.ID = a.TAREFA_ID) horas_previstas, ${somas}
		FROM ${PUB()}.projeto_apontamento a WHERE a.PROJETO_ID = :projeto AND a.SITUACAO <> 'R'${noPeriodo}
		GROUP BY a.ATIVIDADE_ID, a.TAREFA_ID ORDER BY nome_atividade, minutos DESC LIMIT 300`, repl);
	const linha = (l) => ({
		horas: r2(n(l.minutos) / 60), aprovadas: r2(n(l.aprovados) / 60), faturaveis: r2(n(l.faturaveis) / 60), ultimo_lancamento: l.ultimo,
		...(ac.custo ? { custo: r2(l.custo), horas_sem_custo: r2(n(l.sem_custo) / 60) } : {}),
	});
	return {
		ver_custo: ac.custo,
		...(ac.custo ? {} : { bloqueio_custo: { bloqueado: true, permissao: PERMISSAO.custo, mensagem: `Para ver o custo das horas, solicite a liberação no caminho: ${CAMINHO} &gt; Marcar Ver custo (${PERMISSAO.custo})` } }),
		pessoas: pessoas.map((l) => ({ codigo: l.codigo, nome: l.nome, ...linha(l) })),
		atividades: onde.map((l) => ({
			atividade_id: l.atividade_id, nome_atividade: l.nome_atividade, tarefa_id: l.tarefa_id, nome_tarefa: l.nome_tarefa,
			horas_previstas: l.horas_previstas === null ? null : Number(l.horas_previstas), ...linha(l),
		})),
	};
};
module.exports._interno = { hora, duracao, horasTexto, montar, direitosDe, segundaDe, somarDias, chaveLinha, parametros, PERMISSAO, LOG, custoVigente, mesesFechados };
