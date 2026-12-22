const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { mensagem } = require('../../middlewares/permissao_pedagogia');
const { periodo } = require('../geral/projeto_carteira')._interno;
const { DEFINICOES } = require('./cadastros');

/*
 * Pedagogia > Dashboard (tela inicial do módulo): GET /pedagogia/painel. Desktop: PEDAGOGICO/u_dashboardpedagogico.pas
 * (tela sem gráficos desde 2016; a de 2015 mostrava os contratos por status das turmas ativas), com as decisões de
 * 22/12/2026:
 *   - sem permissão própria: cada bloco segue a tela de origem (434.01 Turmas, 1059.01 Pautas, 1061.01 Avaliações,
 *     463.01 Extra classe) e, sem ela, volta { bloqueado, mensagem } com o caminho a liberar;
 *   - só as empresas liberadas ao usuário (Liberação de filial), pela empresa da turma; filtros de empresa, curso e
 *     professor. Professor: o dos horários nos blocos de turma e avaliação, o da aula nos de chamada, o da reposição e,
 *     na extra classe, o responsável. Atividade extra classe não tem curso: esse filtro não vale nela;
 *   - turmas: as mesmas da listagem de Turmas (sem os status "não exibir na consulta"), em andamento e a iniciar. Aluno
 *     ativo = contrato ativo numa delas, contado uma vez (o desktop contava a linha da turma: quem foi transferido ou
 *     removido entrava de novo);
 *   - ocupação: só turmas em andamento com capacidade informada (0 = sem limite);
 *   - frequência: a regra das Pautas (services/pedagogia/chamada.js contarFaltas): reposição com presença vale como
 *     presença e falta justificada não conta nem como falta nem como presença;
 *   - bi: o link de BI do cadastro do usuário no desktop (cad_vend.URL_BI_MENU_PEDAGOGICO), só o do próprio usuário.
 * Os textos e números usam as mesmas expressões das listagens (./cadastros), para o clique abrir a mesma quantidade.
 */

const LIMITE = 8;
const TURMAS_NO_GRAFICO = 10;
const DIAS_TERMINO = 30;
const PERMISSOES = { turmas: '434.01', chamadas: '1059.01', avaliacoes: '1061.01', extra: '463.01' };

const consultar = (sql, replacements = {}) => principal.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const perc = (parte, total) => (total > 0 ? Math.round((parte * 1000) / total) / 10 : null);
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const semBanco = (erro) => ['ER_BAD_DB_ERROR', 'ER_NO_SUCH_TABLE'].includes(codigoDoErro(erro));

/** Um indicador do período com o valor do período de comparação. */
const par = (campo, atual, anterior) => ({ valor: atual[campo], anterior: anterior[campo] });

/** Turmas em andamento e a iniciar, contratos por status e o que sai delas (ocupação, vagas e término). */
async function blocoTurmas({ PED, PRI, PUB, condTurma, repl }) {
	const ANDAMENTO = "IF(t.DATA_INICIO > CURDATE(), 'A_INICIAR', 'EM_ANDAMENTO')";
	const [turmas, status] = await Promise.all([
		consultar(`SELECT t.ID_TURMA codigo, t.DESCRICAO descricao, IFNULL(tc.DESCRICAO, '') nome_curso, ${ANDAMENTO} andamento,
			IFNULL(t.CAPACIDADE_ALUNO, 0) capacidade, IF(t.PERMITIR_MATRICULA = 'False', 'N', 'S') permitir_matricula,
			DATE_FORMAT(NULLIF(t.DATA_INICIO, '0000-00-00'), '%Y-%m-%d') data_inicio, DATE_FORMAT(NULLIF(t.DATA_TERMINO, '0000-00-00'), '%Y-%m-%d') data_termino,
			IF(t.DATA_TERMINO BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL ${DIAS_TERMINO} DAY), 'S', 'N') termina_logo,
			(SELECT COUNT(*) FROM ${PED}.contrato_turma ct WHERE ct.LIG_ID_TURMA_ORIGEM = t.ID_TURMA AND ct.SITUACAO = 'True') alunos
			FROM ${PED}.turma t LEFT JOIN ${PED}.curso tc ON tc.ID_CURSO = t.LIG_ID_CURSO LEFT JOIN ${PUB}.cad_status ts ON ts.CODIGO = t.LIG_ID_STATUS
			WHERE ${condTurma} ORDER BY t.DESCRICAO`, repl),
		consultar(`SELECT o.STATUS codigo, IFNULL(TRIM(so.DESCRICAO), '') nome, so.COR cor, COUNT(DISTINCT ct.LIG_ID_CONTRATO) quantidade
			FROM ${PED}.turma t JOIN ${PED}.contrato_turma ct ON ct.LIG_ID_TURMA_ORIGEM = t.ID_TURMA AND ct.SITUACAO = 'True'
			LEFT JOIN ${PUB}.cad_status ts ON ts.CODIGO = t.LIG_ID_STATUS
			LEFT JOIN ${PRI}.cad_orca o ON o.CODIGO = ct.LIG_ID_CONTRATO LEFT JOIN ${PUB}.cad_status so ON so.CODIGO = o.STATUS
			WHERE ${condTurma} GROUP BY o.STATUS, so.DESCRICAO, so.COR ORDER BY quantidade DESC, nome`, repl),
	]);
	const lista = turmas.map((t) => {
		const capacidade = n(t.capacidade);
		const alunos = n(t.alunos);
		return { ...t, codigo: n(t.codigo), capacidade, alunos, vagas: capacidade > 0 ? Math.max(capacidade - alunos, 0) : null, ocupacao: perc(alunos, capacidade) };
	});
	const emAndamento = lista.filter((t) => t.andamento === 'EM_ANDAMENTO');
	const comCapacidade = emAndamento.filter((t) => t.capacidade > 0);
	const comVagas = lista.filter((t) => t.permitir_matricula === 'S' && t.vagas > 0).sort((a, b) => String(a.data_inicio).localeCompare(String(b.data_inicio)));
	const terminando = emAndamento.filter((t) => t.termina_logo === 'S').sort((a, b) => a.data_termino.localeCompare(b.data_termino));
	const alunosCapacidade = comCapacidade.reduce((s, t) => s + t.alunos, 0);
	const capacidade = comCapacidade.reduce((s, t) => s + t.capacidade, 0);
	return {
		em_andamento: emAndamento.length, a_iniciar: lista.length - emAndamento.length,
		alunos: status.reduce((s, x) => s + n(x.quantidade), 0),
		ocupacao: { percentual: perc(alunosCapacidade, capacidade), alunos: alunosCapacidade, capacidade, turmas: comCapacidade.length, sem_capacidade: emAndamento.length - comCapacidade.length },
		contratos_status: status.map((x) => ({ codigo: n(x.codigo), nome: x.nome || 'Sem status', cor: x.cor === null ? null : n(x.cor), quantidade: n(x.quantidade) })),
		ocupacao_turmas: [...comCapacidade].sort((a, b) => b.ocupacao - a.ocupacao).slice(0, TURMAS_NO_GRAFICO),
		com_vagas: { total: comVagas.length, vagas: comVagas.reduce((s, t) => s + t.vagas, 0), itens: comVagas.slice(0, LIMITE) },
		terminando: { total: terminando.length, dias: DIAS_TERMINO, itens: terminando.slice(0, LIMITE) },
	};
}

/** Aulas, chamadas, frequência, faltas, evasão e reposições. */
async function blocoChamadas(c, per) {
	const { PED, PRI, PUB, condAula, condTurma, condReposicao, repl } = c;
	const JOIN_TURMA = `JOIN ${PED}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA`;
	const REPOSICAO = `LEFT JOIN ${PED}.pauta_aula_reposicao r ON r.ID_REPOSICAO = (SELECT MAX(r2.ID_REPOSICAO) FROM ${PED}.pauta_aula_reposicao r2 WHERE r2.LIG_ID_PAUTA_AULA = pa.ID_CONTROLE)`;
	const PRESENTE = "(IFNULL(pa.PRESENCA, '') = 'True' OR IFNULL(r.PRESENCA, '') = 'True')";
	const JUSTIFICADA = "IFNULL(pa.FALTA_JUSTIFICADA, '') = 'True'";
	const NUMEROS = `SUM(${PRESENTE}) presencas, SUM(NOT ${PRESENTE} AND ${JUSTIFICADA}) justificadas, SUM(NOT ${PRESENTE} AND NOT ${JUSTIFICADA}) faltas`;
	const DE_ALUNOS = `FROM ${PED}.pauta p ${JOIN_TURMA} JOIN ${PED}.pauta_aula pa ON pa.LIG_ID_PAUTA = p.ID_PAUTA ${REPOSICAO}
		WHERE p.SITUACAO_PAUTA = 'True' AND p.AULA_DATA BETWEEN :ini AND :fim ${condAula}`;
	const AULA = `p.ID_PAUTA codigo, DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data, TIME_FORMAT(p.AULA_HORA, '%H:%i') hora, p.LIG_ID_TURMA turma, t.DESCRICAO nome_turma,
		IFNULL(d.DESCRICAO, '') nome_disciplina, IFNULL(v.NOME, '') nome_professor, IF(p.SITUACAO_PAUTA = 'True', 'LANCADA', 'PREVISTA') situacao`;
	const DE_AULA = `FROM ${PED}.pauta p ${JOIN_TURMA} LEFT JOIN ${PED}.disciplina d ON d.ID_DISCIPLINA = p.LIG_ID_DISCIPLINA LEFT JOIN ${PUB}.cad_vend v ON v.CODIGO = p.LIG_ID_PROFESSOR`;
	const ATRASADA = `p.SITUACAO_PAUTA <> 'True' AND p.AULA_DATA < CURDATE() ${condAula}`;

	const doPeriodo = async ({ ini, fim }) => {
		const datas = { ...repl, ini, fim };
		const [[aulas], [alunos], [repos]] = await Promise.all([
			consultar(`SELECT COUNT(*) previstas, SUM(p.SITUACAO_PAUTA = 'True') dadas FROM ${PED}.pauta p ${JOIN_TURMA} WHERE p.AULA_DATA BETWEEN :ini AND :fim ${condAula}`, datas),
			consultar(`SELECT ${NUMEROS} ${DE_ALUNOS}`, datas),
			consultar(`SELECT COUNT(*) total, SUM(rp.PRESENCA = 'True') compareceram, SUM(rp.PRESENCA = 'False') faltaram
				FROM ${PED}.pauta_aula_reposicao rp JOIN ${PED}.pauta_aula pa ON pa.ID_CONTROLE = rp.LIG_ID_PAUTA_AULA JOIN ${PED}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA ${JOIN_TURMA}
				WHERE rp.DATA_REPOSICAO BETWEEN :ini AND :fim ${condReposicao}`, datas),
		]);
		const presencas = n(alunos && alunos.presencas);
		const faltas = n(alunos && alunos.faltas);
		return {
			aulas_dadas: n(aulas && aulas.dadas), aulas_previstas: n(aulas && aulas.previstas), presencas, faltas, justificadas: n(alunos && alunos.justificadas),
			frequencia: perc(presencas, presencas + faltas), reposicoes: n(repos && repos.total), compareceram: n(repos && repos.compareceram), faltaram: n(repos && repos.faltaram),
		};
	};

	// Faltas sem justificativa, sem reposição e sem contato no período: a mesma condição da tela Aluno x presença
	const presencas = DEFINICOES.presencas;
	const [condSituacao, replSituacao] = presencas.filtros.situacao('FALTA');
	const [condContato, replContato] = presencas.filtros.contato('N');
	const deFaltas = `FROM ${PED}.pauta_aula pa ${presencas.joins({ PED, PRI, PUB })}
		WHERE ${condSituacao} AND ${condContato} AND p.AULA_DATA BETWEEN :ini AND :fim ${condAula}`;
	const replFaltas = { ...repl, ...replSituacao, ...replContato, ini: per.ini, fim: per.fim };

	const [atual, anterior, semanas, [evasao], [atrasadas], itensAtrasadas, proximas, [aulasHoje], [semContato], itensSemContato] = await Promise.all([
		doPeriodo(per), doPeriodo(per.anterior),
		consultar(`SELECT DATE_FORMAT(DATE_SUB(p.AULA_DATA, INTERVAL WEEKDAY(p.AULA_DATA) DAY), '%Y-%m-%d') semana, ${NUMEROS} ${DE_ALUNOS} GROUP BY semana ORDER BY semana`, { ...repl, ini: per.ini, fim: per.fim }),
		// Contrato ativo na turma cuja última chamada nela está em evasão (faltas seguidas no limite do parâmetro da empresa)
		consultar(`SELECT COUNT(DISTINCT x.contrato) quantidade FROM (
				SELECT pa.LIG_ID_CONTRATO contrato, p.LIG_ID_TURMA turma,
					SUBSTRING_INDEX(GROUP_CONCAT(IFNULL(pa.EVASAO, 'N') ORDER BY p.AULA_DATA DESC, p.AULA_HORA DESC, p.ID_PAUTA DESC), ',', 1) evasao
				FROM ${PED}.turma t LEFT JOIN ${PUB}.cad_status ts ON ts.CODIGO = t.LIG_ID_STATUS
				JOIN ${PED}.pauta p ON p.LIG_ID_TURMA = t.ID_TURMA AND p.SITUACAO_PAUTA = 'True' JOIN ${PED}.pauta_aula pa ON pa.LIG_ID_PAUTA = p.ID_PAUTA
				WHERE ${condTurma} GROUP BY pa.LIG_ID_CONTRATO, p.LIG_ID_TURMA) x
			JOIN ${PED}.contrato_turma ct ON ct.LIG_ID_CONTRATO = x.contrato AND ct.LIG_ID_TURMA_ORIGEM = x.turma AND ct.SITUACAO = 'True'
			WHERE x.evasao = 'S'`, repl),
		consultar(`SELECT COUNT(*) total FROM ${PED}.pauta p ${JOIN_TURMA} WHERE ${ATRASADA}`, repl),
		consultar(`SELECT ${AULA}, DATEDIFF(CURDATE(), p.AULA_DATA) dias ${DE_AULA} WHERE ${ATRASADA} ORDER BY p.AULA_DATA DESC, p.AULA_HORA DESC, p.ID_PAUTA LIMIT ${LIMITE}`, repl),
		consultar(`SELECT ${AULA}, IF(p.AULA_DATA = CURDATE(), 'S', 'N') hoje ${DE_AULA} WHERE p.AULA_DATA >= CURDATE() ${condAula} ORDER BY p.AULA_DATA, p.AULA_HORA, p.ID_PAUTA LIMIT ${LIMITE}`, repl),
		consultar(`SELECT COUNT(*) total, SUM(p.SITUACAO_PAUTA = 'True') lancadas FROM ${PED}.pauta p ${JOIN_TURMA} WHERE p.AULA_DATA = CURDATE() ${condAula}`, repl),
		consultar(`SELECT COUNT(*) total ${deFaltas}`, replFaltas),
		consultar(`SELECT pa.LIG_ID_CONTRATO contrato, IFNULL(c.NOME, '') nome_aluno, t.DESCRICAO nome_turma, IFNULL(d.DESCRICAO, '') nome_disciplina,
			DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data, IFNULL(pa.FALTAS_CONSECUTIVAS, 0) faltas_consecutivas, IFNULL(pa.EVASAO, 'N') evasao
			${deFaltas} ORDER BY p.AULA_DATA DESC, pa.FALTAS_CONSECUTIVAS DESC, c.NOME, pa.ID_CONTROLE LIMIT ${LIMITE}`, replFaltas),
	]);
	const total = (l) => n(l && l.total);
	return {
		hoje: { evasao: n(evasao && evasao.quantidade), atrasadas: total(atrasadas), aulas: total(aulasHoje), aulas_lancadas: n(aulasHoje && aulasHoje.lancadas) },
		no_periodo: Object.fromEntries(Object.keys(atual).map((k) => [k, par(k, atual, anterior)])),
		semanas: semanas.map((s) => ({ semana: s.semana, presencas: n(s.presencas), faltas: n(s.faltas), justificadas: n(s.justificadas), frequencia: perc(n(s.presencas), n(s.presencas) + n(s.faltas)) })),
		atrasadas: { total: total(atrasadas), itens: itensAtrasadas },
		proximas: { itens: proximas },
		sem_contato: { total: total(semContato), itens: itensSemContato },
	};
}

/** Média das notas lançadas nas avaliações com data no período. */
async function blocoAvaliacoes({ PED, PRI, PUB, condAvaliacao, repl }, per) {
	const def = DEFINICOES.avaliacoes;
	await def.preparar({ consultar, PED, PRI, PUB });
	const DATA = def.ordenacoes.data;
	const doPeriodo = async ({ ini, fim }) => {
		const [l] = await consultar(`SELECT COUNT(DISTINCT a.ID_AVALIACAO) avaliacoes, COUNT(nt.NOTA) notas, AVG(nt.NOTA) media
			FROM ${PED}.avaliacoes a JOIN ${PED}.turma t ON t.ID_TURMA = a.LIG_ID_TURMA LEFT JOIN ${PED}.avaliacoes_notas nt ON nt.LIG_ID_AVALIACAO = a.ID_AVALIACAO
			WHERE ${DATA} BETWEEN :ini AND :fim ${condAvaliacao}`, { ...repl, ini, fim });
		return { avaliacoes: n(l && l.avaliacoes), notas: n(l && l.notas), media: l && l.media !== null && l.media !== undefined ? Math.round(Number(l.media) * 10) / 10 : null };
	};
	const [atual, anterior] = await Promise.all([doPeriodo(per), doPeriodo(per.anterior)]);
	return Object.fromEntries(Object.keys(atual).map((k) => [k, par(k, atual, anterior)]));
}

/** Atividades extra classe ativas e não concluídas: andamento pelas datas das aulas, matrículas e vagas. */
async function blocoExtra(req, { PED, filtros, repl }) {
	const def = DEFINICOES.extra_classes;
	let cond = await def.restricao(req);
	if (filtros.empresa) cond += ` AND ${def.filtros.empresa(String(filtros.empresa))[0]}`;
	if (filtros.professor) cond += ' AND x.LIG_ID_RESPONSAVEL = :professor';
	const linhas = await consultar(`SELECT x.ID_EXTRA_CLASSE codigo, IFNULL(x.CAPACIDADE, 0) capacidade,
		(SELECT MIN(h.DATA_ATIVIDADE) > CURDATE() FROM ${PED}.extra_classe_horario h WHERE h.LIG_ID_EXTRA_CLASSE = x.ID_EXTRA_CLASSE) a_iniciar,
		(SELECT MAX(h.DATA_ATIVIDADE) < CURDATE() FROM ${PED}.extra_classe_horario h WHERE h.LIG_ID_EXTRA_CLASSE = x.ID_EXTRA_CLASSE) encerrada,
		(SELECT COUNT(*) FROM ${PED}.extra_classe_matricula m WHERE m.LIG_ID_EXTRA_CLASSE = x.ID_EXTRA_CLASSE AND ${def.MAT_ATIVA('m')}) matriculas
		FROM ${PED}.extra_classe x WHERE x.SITUACAO <> 'False' AND IFNULL(x.CONCLUIDO, 'N') <> 'S' ${cond}`, { ...repl, filtro_empresa: filtros.empresa });
	const r = { em_andamento: 0, a_iniciar: 0, aulas_encerradas: 0, sem_aulas: 0, matriculas: 0, vagas: 0, com_vagas: 0 };
	for (const l of linhas) {
		if (l.a_iniciar === null) r.sem_aulas += 1;
		else if (n(l.a_iniciar)) r.a_iniciar += 1;
		else if (n(l.encerrada)) { r.aulas_encerradas += 1; continue; } else r.em_andamento += 1;
		const vagas = n(l.capacidade) > 0 ? Math.max(n(l.capacidade) - n(l.matriculas), 0) : 0;
		r.matriculas += n(l.matriculas);
		r.vagas += vagas;
		if (vagas) r.com_vagas += 1;
	}
	return r;
}

/** Link de BI do usuário (cadastro de vendedores do desktop): só http(s); base sem a coluna fica sem o link. */
async function linkBi(PUB, usuario) {
	const [l] = await consultar(`SELECT URL_BI_MENU_PEDAGOGICO url FROM ${PUB}.cad_vend WHERE CODIGO = :usuario`, { usuario: n(usuario) }).catch(() => []);
	const url = String((l && l.url) || '').trim();
	return /^https?:\/\/\S+$/i.test(url) ? url : null;
}

/** Cursos e professores das turmas das empresas liberadas (listas dos filtros). */
async function opcoes({ PED, PUB, restricao }) {
	const [cursos, professores] = await Promise.all([
		consultar(`SELECT DISTINCT c.ID_CURSO valor, c.DESCRICAO texto FROM ${PED}.turma t JOIN ${PED}.curso c ON c.ID_CURSO = t.LIG_ID_CURSO WHERE 1 = 1 ${restricao} ORDER BY c.DESCRICAO`),
		consultar(`SELECT v.CODIGO valor, v.NOME texto FROM ${PUB}.cad_vend v WHERE v.CODIGO IN (
				SELECT h.LIG_ID_PROFESSOR FROM ${PED}.turma_horario h JOIN ${PED}.turma t ON t.ID_TURMA = h.LIG_ID_TURMA WHERE 1 = 1 ${restricao}
				UNION SELECT p.LIG_ID_PROFESSOR FROM ${PED}.pauta p JOIN ${PED}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA WHERE 1 = 1 ${restricao}) ORDER BY v.NOME`),
	]);
	return { cursos, professores };
}

module.exports.painel = async function (req, res) {
	try {
		const q = req.query || {};
		const per = periodo(q);
		if (per.erros) return res.status(422).json({ message: per.erros.join(' '), erros: per.erros });
		const filtros = {};
		for (const [campo, rotulo] of [['empresa', 'a empresa'], ['curso', 'o curso'], ['professor', 'o professor']]) {
			const v = String(q[campo] || '').trim();
			if (v && !/^\d{1,10}$/.test(v)) return res.status(422).json({ message: `Escolha ${rotulo} da lista.` });
			filtros[campo] = Number(v) || 0;
		}
		if (filtros.empresa && !(await filiais.liberada(req, filtros.empresa))) return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você.' });

		const PED = bancoEmpresa.banco('pedagogico');
		const PRI = bancoEmpresa.banco('principal');
		const PUB = bancoEmpresa.banco('publico');
		const { turmas } = DEFINICOES;
		await turmas.preparar({ consultar, PED });
		const EMPRESA = turmas.EMPRESA(PED, 't');
		const restricao = await filiais.condicao(req, EMPRESA);
		const base = `${restricao}${filtros.empresa ? ` AND ${EMPRESA} = :empresa` : ''}${filtros.curso ? ' AND t.LIG_ID_CURSO = :curso' : ''}`;
		const noHorario = filtros.professor ? ` AND EXISTS (SELECT 1 FROM ${PED}.turma_horario fh WHERE fh.LIG_ID_TURMA = t.ID_TURMA AND fh.LIG_ID_PROFESSOR = :professor)` : '';
		const c = {
			PED, PRI, PUB, filtros, restricao, repl: filtros,
			// Turma em andamento ou a iniciar, sem os status ocultos da listagem de Turmas (apelidos t e ts)
			condTurma: `(t.DATA_TERMINO IS NULL OR t.DATA_TERMINO = '0000-00-00' OR t.DATA_TERMINO >= CURDATE() OR t.DATA_INICIO > CURDATE())
				AND IFNULL(ts.NAO_EXIBIR_TURMA_CONSULTA, 'False') <> 'True' ${base}${noHorario}`,
			condAula: `${base}${filtros.professor ? ' AND p.LIG_ID_PROFESSOR = :professor' : ''}`,
			condReposicao: `${base}${filtros.professor ? ' AND rp.LIG_ID_PROFESSOR = :professor' : ''}`,
			condAvaliacao: `${base}${noHorario}`,
		};
		const calculos = {
			turmas: () => blocoTurmas(c), chamadas: () => blocoChamadas(c, per), avaliacoes: () => blocoAvaliacoes(c, per), extra: () => blocoExtra(req, c),
		};
		const blocos = await Promise.all(Object.entries(PERMISSOES).map(async ([bloco, codigo]) => [
			bloco, (await helper.verificarPermissao(codigo, req.userId)) ? await calculos[bloco]() : { bloqueado: true, permissao: codigo, mensagem: mensagem(codigo) },
		]));
		const resposta = { periodo: per, ...Object.fromEntries(blocos), bi: await linkBi(PUB, req.userId) };
		if (q.opcoes === '1') {
			const alguma = blocos.some(([, b]) => !b.bloqueado);
			resposta.opcoes = alguma ? await opcoes(c) : { cursos: [], professores: [] };
		}
		return res.json(resposta);
	} catch (erro) {
		if (semBanco(erro)) return res.status(503).json({ message: 'O banco desta empresa não tem o módulo Pedagogia. Atualize o banco pelo MaestriaTech desktop e tente de novo.' });
		console.error('Erro no painel da Pedagogia:', erro);
		return res.status(500).json({ message: 'Não foi possível calcular o painel da Pedagogia agora.' });
	}
};
