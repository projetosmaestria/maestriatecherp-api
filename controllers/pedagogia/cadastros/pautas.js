/*
 * Pedagogia > Pautas de chamada: listagem das aulas (tabela pauta do banco da Pedagogia) — as previstas (pré-pautas,
 * SITUACAO_PAUTA 'False') e as lançadas ('True'). Desktop: PEDAGOGICO/forms_consulta/u_consultapauta.pas e
 * data_module/u_dm_pauta.pas (PrepararConsulta), com as decisões de 21/12/2026. Só a listagem, o filtro avançado, as
 * colunas, as opções e a prévia passam pelo motor (somenteLeitura): lançar, alterar e excluir a chamada, finalizar a
 * disciplina, justificar falta e reposição ficam em controllers/pedagogia/pauta_acoes.js.
 * A aula pertence à empresa da turma: só as das empresas liberadas ao usuário (Liberação de filial).
 */

const filiais = require('../../../utils/filiais_usuario');
const turmas = require('./turmas');
const chamada = require('../../../services/pedagogia/chamada');

const P = 'p';
const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');
const data = (coluna) => `DATE_FORMAT(NULLIF(${P}.${coluna}, '0000-00-00'), '%Y-%m-%d')`;
const NOME_EMPRESA = (e) => `COALESCE(NULLIF(TRIM(${e}.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(${e}.NOME_FANTASIA), ''), ${e}.RAZAO_SOCIAL)`;
const EMPRESA = () => turmas.EMPRESA(banco(), 't');

const SITUACAO = `IF(${P}.SITUACAO_PAUTA = 'True', 'LANCADA', 'PREVISTA')`;
const SITUACOES = { PREVISTA: 'Prevista', LANCADA: 'Lançada' };
const ALUNOS = (PED) => `(SELECT COUNT(*) FROM ${PED}.pauta_aula x WHERE x.LIG_ID_PAUTA = ${P}.ID_PAUTA)`;
const PRESENTES = (PED) => `(SELECT COUNT(*) FROM ${PED}.pauta_aula x WHERE x.LIG_ID_PAUTA = ${P}.ID_PAUTA AND x.PRESENCA = 'True')`;
const FALTAS = (PED) => `(SELECT COUNT(*) FROM ${PED}.pauta_aula x WHERE x.LIG_ID_PAUTA = ${P}.ID_PAUTA AND x.PRESENCA <> 'True')`;
const PERC = (PED) => `IF(${ALUNOS(PED)} > 0, ROUND(${PRESENTES(PED)} * 100 / ${ALUNOS(PED)}, 1), NULL)`;
const CONTEUDOS = (PED) => `(SELECT COUNT(*) FROM ${PED}.pauta_conteudo x WHERE x.LIG_ID_PAUTA = ${P}.ID_PAUTA)`;
const DIAS_SEMANA = ['DOMINGO', 'SEGUNDA-FEIRA', 'TERCA-FEIRA', 'QUARTA-FEIRA', 'QUINTA-FEIRA', 'SEXTA-FEIRA', 'SABADO'];

const listaEmpresas = (consultar, PRI, cond) => consultar(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', ${NOME_EMPRESA('e')}) texto
	FROM ${PRI}.empresas e WHERE 1 = 1 ${cond} ORDER BY e.FILIAL`);

module.exports = {
	chave: 'pautas',
	tela: 'pedagogia_pautas',
	item: '1059',
	tabela: 'pauta',
	pk: 'ID_PAUTA',
	alias: P,
	nome: { singular: 'pauta', plural: 'pautas', artigo: 'a' },
	somenteLeitura: true,
	SITUACOES,
	EMPRESA,

	preparar: (c) => turmas.preparar(c),

	joins: ({ PED, PRI, PUB }) => `JOIN ${PED}.turma t ON t.ID_TURMA = ${P}.LIG_ID_TURMA
		LEFT JOIN ${PED}.curso tc ON tc.ID_CURSO = t.LIG_ID_CURSO
		LEFT JOIN ${PED}.disciplina d ON d.ID_DISCIPLINA = ${P}.LIG_ID_DISCIPLINA
		LEFT JOIN ${PUB}.cad_vend v ON v.CODIGO = ${P}.LIG_ID_PROFESSOR
		LEFT JOIN ${PRI}.empresas te ON te.FILIAL = ${EMPRESA()}`,
	restricao: (req) => filiais.condicao(req, EMPRESA()),

	select: ({ PED }) => `${P}.ID_PAUTA codigo, ${data('AULA_DATA')} data, TIME_FORMAT(${P}.AULA_HORA, '%H:%i') hora, TIME_FORMAT(${P}.AULA_TEMPO, '%H:%i') tempo,
		ROUND(TIME_TO_SEC(${P}.AULA_TEMPO) / 60) minutos, UPPER(ELT(DAYOFWEEK(${P}.AULA_DATA), ${DIAS_SEMANA.map((d) => `'${d}'`).join(', ')})) dia_semana,
		${P}.LIG_ID_TURMA turma, t.DESCRICAO nome_turma, t.LIG_ID_CURSO curso, IFNULL(tc.DESCRICAO, '') nome_curso,
		${P}.LIG_ID_DISCIPLINA disciplina, IFNULL(d.DESCRICAO, '') nome_disciplina, IFNULL(d.SIGLA, '') sigla_disciplina,
		${P}.LIG_ID_PROFESSOR professor, IFNULL(v.NOME, '') nome_professor,
		${EMPRESA()} empresa, IFNULL(${NOME_EMPRESA('te')}, '') nome_empresa,
		${SITUACAO} situacao, ${P}.PRE_PAUTA_MANUAL manual, IF(${P}.SITUACAO_DISCIPLINA = 'True', 'S', 'N') disciplina_finalizada,
		IFNULL(${P}.JUSTIFICATIVA, '') justificativa_professor,
		${ALUNOS(PED)} qtd_alunos, ${PRESENTES(PED)} presentes, ${FALTAS(PED)} faltas, ${PERC(PED)} perc_presenca,
		${P}.FREQUENTE frequente, ${P}.EVASAO evasao, ${CONTEUDOS(PED)} qtd_conteudos,
		${data('DATA_CADASTRO')} data_cadastro, ${data('DATA_ALTERACAO')} data_alteracao`,
	busca: { textos: ['t.DESCRICAO', 'tc.DESCRICAO', 'd.DESCRICAO', 'd.SIGLA', 'v.NOME'], codigos: [`${P}.ID_PAUTA`] },
	filtros: {
		situacao: (v) => (SITUACOES[v] ? [`${SITUACAO} = :filtro_situacao`, { filtro_situacao: v }] : null),
		empresa: (v) => (/^\d+$/.test(v) ? [`${EMPRESA()} = :filtro_empresa`, { filtro_empresa: Number(v) }] : null),
		curso: (v) => (/^\d+$/.test(v) ? ['t.LIG_ID_CURSO = :filtro_curso', { filtro_curso: Number(v) }] : null),
		turma: (v) => (/^\d+$/.test(v) ? [`${P}.LIG_ID_TURMA = :filtro_turma`, { filtro_turma: Number(v) }] : null),
		disciplina: (v) => (/^\d+$/.test(v) ? [`${P}.LIG_ID_DISCIPLINA = :filtro_disciplina`, { filtro_disciplina: Number(v) }] : null),
		professor: (v) => (/^\d+$/.test(v) ? [`${P}.LIG_ID_PROFESSOR = :filtro_professor`, { filtro_professor: Number(v) }] : null),
		data_de: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? [`${P}.AULA_DATA >= :filtro_data_de`, { filtro_data_de: v }] : null),
		data_ate: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? [`${P}.AULA_DATA <= :filtro_data_ate`, { filtro_data_ate: v }] : null),
		contrato: (v) => (/^\d+$/.test(v) ? [`EXISTS (SELECT 1 FROM ${banco()}.pauta_aula fa WHERE fa.LIG_ID_PAUTA = ${P}.ID_PAUTA AND fa.LIG_ID_CONTRATO = :filtro_contrato)`, { filtro_contrato: Number(v) }] : null),
		aluno: (v) => (/^\d+$/.test(v) ? [`EXISTS (SELECT 1 FROM ${banco()}.pauta_aula fa WHERE fa.LIG_ID_PAUTA = ${P}.ID_PAUTA AND fa.LIG_ID_ALUNO = :filtro_aluno)`, { filtro_aluno: Number(v) }] : null),
	},
	ordenacoes: {
		codigo: `${P}.ID_PAUTA`, data: `TIMESTAMP(${P}.AULA_DATA, IFNULL(${P}.AULA_HORA, '00:00:00'))`, hora: `${P}.AULA_HORA`, nome_turma: 't.DESCRICAO', nome_curso: 'nome_curso',
		nome_disciplina: 'nome_disciplina', nome_professor: 'nome_professor', nome_empresa: 'nome_empresa', situacao: 'situacao',
		qtd_alunos: 'qtd_alunos', presentes: 'presentes', faltas: 'faltas', perc_presenca: 'perc_presenca', frequente: `${P}.FREQUENTE`,
		evasao: `${P}.EVASAO`, disciplina_finalizada: 'disciplina_finalizada', minutos: `${P}.AULA_TEMPO`, data_alteracao: `${P}.DATA_ALTERACAO`,
		// Mais recentes primeiro (data e hora), como a consulta do desktop pelo número
		data_desc: `TIMESTAMPDIFF(SECOND, TIMESTAMP(${P}.AULA_DATA, IFNULL(${P}.AULA_HORA, '00:00:00')), '2100-01-01 00:00:00')`,
	},
	ordemPadrao: 'data_desc',

	campos: () => ({
		codigo: { rotulo: 'Número da pauta', grupo: 'Aula', tipo: 'numero', sql: `${P}.ID_PAUTA` },
		situacao: { rotulo: 'Situação', grupo: 'Aula', tipo: 'lista', valorTexto: true, sql: SITUACAO },
		data: { rotulo: 'Data da aula', grupo: 'Aula', tipo: 'data', sql: data('AULA_DATA') },
		ja_passou: { rotulo: 'Aula até hoje', grupo: 'Aula', tipo: 'sn', sql: `IF(${P}.AULA_DATA <= CURDATE(), 'S', 'N')` },
		dia_semana: { rotulo: 'Dia da semana', grupo: 'Aula', tipo: 'lista', valorTexto: true, sql: `UPPER(ELT(DAYOFWEEK(${P}.AULA_DATA), ${DIAS_SEMANA.map((d) => `'${d}'`).join(', ')}))` },
		minutos: { rotulo: 'Duração (minutos)', grupo: 'Aula', tipo: 'numero', sql: `ROUND(TIME_TO_SEC(${P}.AULA_TEMPO) / 60)` },
		manual: { rotulo: 'Aula a mais (pré-pauta manual)', grupo: 'Aula', tipo: 'sn', sql: `${P}.PRE_PAUTA_MANUAL` },
		get empresa() { return { rotulo: 'Empresa', grupo: 'Turma', tipo: 'lista', sql: EMPRESA() }; },
		curso: { rotulo: 'Curso', grupo: 'Turma', tipo: 'lista', sql: 't.LIG_ID_CURSO' },
		turma: { rotulo: 'Turma', grupo: 'Turma', tipo: 'lista', sql: `${P}.LIG_ID_TURMA` },
		disciplina: { rotulo: 'Disciplina', grupo: 'Aula', tipo: 'lista', sql: `${P}.LIG_ID_DISCIPLINA` },
		disciplina_finalizada: { rotulo: 'Disciplina finalizada', grupo: 'Aula', tipo: 'sn', sql: `IF(${P}.SITUACAO_DISCIPLINA = 'True', 'S', 'N')` },
		professor: { rotulo: 'Professor', grupo: 'Aula', tipo: 'lista', sql: `${P}.LIG_ID_PROFESSOR` },
		troca_professor: { rotulo: 'Professor trocado (com justificativa)', grupo: 'Aula', tipo: 'sn', sql: `IF(TRIM(IFNULL(${P}.JUSTIFICATIVA, '')) <> '', 'S', 'N')` },
		get qtd_alunos() { return { rotulo: 'Alunos na chamada', grupo: 'Chamada', tipo: 'numero', sql: ALUNOS(banco()) }; },
		get presentes() { return { rotulo: 'Presentes', grupo: 'Chamada', tipo: 'numero', sql: PRESENTES(banco()) }; },
		get faltas() { return { rotulo: 'Faltas', grupo: 'Chamada', tipo: 'numero', sql: FALTAS(banco()) }; },
		get perc_presenca() { return { rotulo: '% de presença', grupo: 'Chamada', tipo: 'numero', sql: PERC(banco()) }; },
		frequente: { rotulo: 'Alunos frequentes', grupo: 'Chamada', tipo: 'numero', sql: `${P}.FREQUENTE`, ajuda: 'Alunos da chamada com status que conta frequência, na data em que a chamada foi gravada.' },
		evasao: { rotulo: 'Evasão da turma', grupo: 'Chamada', tipo: 'numero', sql: `${P}.EVASAO`, ajuda: 'Frequentes desta aula menos os da aula anterior: negativo é perda de alunos, positivo é ganho.' },
		get faltas_justificadas() { return { rotulo: 'Faltas justificadas', grupo: 'Chamada', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${banco()}.pauta_aula x WHERE x.LIG_ID_PAUTA = ${P}.ID_PAUTA AND x.FALTA_JUSTIFICADA = 'True')` }; },
		get reposicoes() { return { rotulo: 'Reposições agendadas', grupo: 'Chamada', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${banco()}.pauta_aula x JOIN ${banco()}.pauta_aula_reposicao r ON r.LIG_ID_PAUTA_AULA = x.ID_CONTROLE WHERE x.LIG_ID_PAUTA = ${P}.ID_PAUTA)` }; },
		get qtd_conteudos() { return { rotulo: 'Conteúdos dados', grupo: 'Chamada', tipo: 'numero', sql: CONTEUDOS(banco()) }; },
		diario: { rotulo: 'Diário de classe', grupo: 'Chamada', tipo: 'texto', sql: `IFNULL(${P}.OBS, '')` },
		data_alteracao: { rotulo: 'Data do lançamento ou alteração', grupo: 'Aula', tipo: 'data', sql: data('DATA_ALTERACAO') },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Nº', grupo: 'Aula', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		data: { rotulo: 'Aula', grupo: 'Aula', tipo: 'aula', fixa: true, padrao: true, dado: 'data', ordem: 'data' },
		nome_turma: { rotulo: 'Turma', grupo: 'Turma', tipo: 'titulo', padrao: true, dado: 'nome_turma', ordem: 'nome_turma' },
		nome_curso: { rotulo: 'Curso', grupo: 'Turma', tipo: 'texto', dado: 'nome_curso', ordem: 'nome_curso' },
		nome_disciplina: { rotulo: 'Disciplina', grupo: 'Aula', tipo: 'disciplina', padrao: true, dado: 'nome_disciplina', ordem: 'nome_disciplina' },
		nome_professor: { rotulo: 'Professor', grupo: 'Aula', tipo: 'texto', padrao: true, dado: 'nome_professor', ordem: 'nome_professor' },
		nome_empresa: { rotulo: 'Empresa', grupo: 'Turma', tipo: 'texto', dado: 'nome_empresa', ordem: 'nome_empresa' },
		minutos: { rotulo: 'Duração', grupo: 'Aula', tipo: 'horas', dado: 'minutos', ordem: 'minutos' },
		presentes: { rotulo: 'Presença', grupo: 'Chamada', tipo: 'presenca', padrao: true, dado: 'presentes', ordem: 'perc_presenca' },
		faltas: { rotulo: 'Faltas', grupo: 'Chamada', tipo: 'numero', dado: 'faltas', ordem: 'faltas' },
		frequente: { rotulo: 'Frequentes', grupo: 'Chamada', tipo: 'numero', dado: 'frequente', ordem: 'frequente' },
		evasao: { rotulo: 'Evasão', grupo: 'Chamada', tipo: 'evasao', padrao: true, dado: 'evasao', ordem: 'evasao' },
		situacao: { rotulo: 'Situação', grupo: 'Aula', tipo: 'situacao_pauta', padrao: true, dado: 'situacao', ordem: 'situacao' },
		data_alteracao: { rotulo: 'Lançada/alterada em', grupo: 'Aula', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	}),
	atalhos: [
		{ nome: 'Previstas até hoje (sem chamada)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['PREVISTA'] }, { campo: 'ja_passou', operador: 'sim' }] } },
		{ nome: 'Com faltas', definicao: { op: 'E', itens: [{ campo: 'faltas', operador: 'maior', valor: 0 }] } },
		{ nome: 'Com evasão (perda de alunos)', definicao: { op: 'E', itens: [{ campo: 'evasao', operador: 'menor', valor: 0 }] } },
		{ nome: 'Com reposição agendada', definicao: { op: 'E', itens: [{ campo: 'reposicoes', operador: 'maior', valor: 0 }] } },
	],

	/** Listas da tela: empresas liberadas, cursos, turmas (das empresas liberadas), disciplinas e professores com aula. */
	async opcoes({ consultar, PED, PRI, PUB }, req) {
		await turmas.preparar({ consultar, PED });
		const empresaTurma = turmas.EMPRESA(PED, 't');
		const [empresas, cursos, listaTurmas, disciplinas, professores] = await Promise.all([
			listaEmpresas(consultar, PRI, await filiais.condicao(req, 'e.FILIAL')),
			consultar(`SELECT ID_CURSO valor, DESCRICAO texto FROM ${PED}.curso ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT t.ID_TURMA valor, t.DESCRICAO texto, t.LIG_ID_CURSO curso, ${empresaTurma} empresa FROM ${PED}.turma t
				WHERE 1 = 1 ${await filiais.condicao(req, empresaTurma)} ORDER BY t.DESCRICAO`).catch(() => []),
			consultar(`SELECT d.ID_DISCIPLINA valor, d.DESCRICAO texto FROM ${PED}.disciplina d ORDER BY d.DESCRICAO`).catch(() => []),
			consultar(`SELECT DISTINCT v.CODIGO valor, v.NOME texto FROM ${PED}.pauta p JOIN ${PUB}.cad_vend v ON v.CODIGO = p.LIG_ID_PROFESSOR ORDER BY v.NOME`).catch(() => []),
		]);
		return { empresas, cursos, turmas: listaTurmas, disciplinas, professores, situacoes: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })) };
	},
	async opcoesFiltro(c, req) {
		const o = await module.exports.opcoes(c, req);
		const lista = (l) => l.map((x) => ({ valor: String(x.valor), texto: x.texto }));
		return {
			empresa: lista(o.empresas), curso: lista(o.cursos), turma: lista(o.turmas), disciplina: lista(o.disciplinas), professor: lista(o.professores),
			situacao: o.situacoes,
			dia_semana: DIAS_SEMANA.map((d) => ({ valor: d, texto: turmas.ROTULO_DIA[d] })),
		};
	},

	detalhar(r) {
		['turma', 'curso', 'disciplina', 'professor', 'empresa', 'minutos', 'qtd_alunos', 'presentes', 'faltas', 'frequente', 'evasao', 'qtd_conteudos'].forEach((k) => { r[k] = r[k] === null ? null : Number(r[k]) || 0; });
		r.perc_presenca = r.perc_presenca === null ? null : Number(r.perc_presenca);
	},

	/** Prévia: a chamada (com justificativas e reposições), os conteúdos dados e o diário de classe em texto. */
	async resumo(r, { consultar, PED, PRI, PUB }) {
		const [alunos, conteudos, diario] = await Promise.all([
			consultar(`SELECT pa.ID_CONTROLE controle, pa.LIG_ID_CONTRATO contrato, pa.LIG_ID_ALUNO aluno, IFNULL(c.NOME, '') nome,
				IF(pa.PRESENCA = 'True', 'S', 'N') presente, IF(pa.FALTA_JUSTIFICADA = 'True', 'S', 'N') justificada, IFNULL(pa.FALTA_JUSTIFICATIVA, '') justificativa,
				IFNULL(pa.FALTAS_CONSECUTIVAS, 0) faltas_consecutivas, IFNULL(pa.EVASAO, 'N') evasao,
				IFNULL(TRIM(sa.DESCRICAO), '') status_na_aula, IFNULL(sa.COR, 0) cor_status_na_aula,
				IFNULL(TRIM(st.DESCRICAO), '') status_contrato, IFNULL(st.COR, 0) cor_status,
				r.ID_REPOSICAO reposicao, IF(r.TIPO_REPOSICAO = 1, 'OUTRA_TURMA', IF(r.TIPO_REPOSICAO = 2, 'DIA_ESPECIAL', NULL)) tipo_reposicao,
				DATE_FORMAT(r.DATA_REPOSICAO, '%Y-%m-%d') data_reposicao, TIME_FORMAT(r.HORA_INICIO, '%H:%i') hora_reposicao,
				IF(r.PRESENCA = 'True', 'S', IF(r.PRESENCA = 'False', 'N', '')) presente_reposicao, IFNULL(tr.DESCRICAO, '') turma_reposicao
				FROM ${PED}.pauta_aula pa
				LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
				LEFT JOIN ${PRI}.cad_orca o ON o.CODIGO = pa.LIG_ID_CONTRATO
				LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = o.STATUS
				LEFT JOIN ${PUB}.cad_status sa ON sa.CODIGO = pa.LIG_ID_STATUS
				LEFT JOIN ${PED}.pauta_aula_reposicao r ON r.ID_REPOSICAO = (SELECT MAX(r2.ID_REPOSICAO) FROM ${PED}.pauta_aula_reposicao r2 WHERE r2.LIG_ID_PAUTA_AULA = pa.ID_CONTROLE)
				LEFT JOIN ${PED}.turma tr ON tr.ID_TURMA = r.LIG_ID_TURMA
				WHERE pa.LIG_ID_PAUTA = :codigo ORDER BY c.NOME`, { codigo: r.codigo }).catch(() => []),
			consultar(`SELECT ac.ID_CONTEUDO codigo, ac.DESCRICAO descricao, a.DESCRICAO aula, a.PRIORIDADE ordem_aula, ac.PRIORIDADE ordem
				FROM ${PED}.pauta_conteudo pc JOIN ${PED}.aula_conteudo ac ON ac.ID_CONTEUDO = pc.LIG_ID_CONTEUDO
				JOIN ${PED}.aula a ON a.ID_AULA = ac.LIG_ID_AULA
				WHERE pc.LIG_ID_PAUTA = :codigo ORDER BY a.PRIORIDADE, ac.PRIORIDADE`, { codigo: r.codigo }).catch(() => []),
			consultar(`SELECT IFNULL(OBS, '') obs FROM ${PED}.pauta WHERE ID_PAUTA = :codigo`, { codigo: r.codigo }),
		]);
		return { ...r, alunos, conteudos, diario: chamada.rtfParaTexto(diario[0] && diario[0].obs) };
	},

	montar() { throw Object.assign(new Error('A pauta é lançada pela chamada'), { status: 422 }); },
	usos: () => [],
	semUso: '',
	rotulos: {},
	paraLog: (r) => r,
	descricao: (r) => `${r.nome_turma} - ${r.nome_disciplina} (${r.data})`,
};
