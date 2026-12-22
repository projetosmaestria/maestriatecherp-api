/*
 * Pedagogia > Turmas > Aluno x presença: cada aluno em cada aula com chamada lançada (tabela pauta_aula do banco da
 * Pedagogia), para acompanhar as faltas e fazer o contato. Desktop: PEDAGOGICO/forms_consulta/u_consultaAlunoPresenca.pas
 * e data_module/u_dm_alunoPresenca.pas, com as decisões de 21/12/2026 (o desktop montava a busca juntando o texto no
 * SQL, mostrava só 100 linhas, ligava a aba de reposição pela aula e não pela linha do aluno e escondia as aulas sem
 * professor ou com contrato apagado). Só a listagem, o filtro avançado, as colunas, as opções e a prévia passam pelo
 * motor (somenteLeitura): contato efetuado e frequência do contrato ficam em controllers/pedagogia/presenca_acoes.js;
 * justificar e reposição usam as ações da pauta (pauta_acoes.js), com as mesmas regras.
 * A linha pertence à empresa da turma da aula: só as das empresas liberadas ao usuário (Liberação de filial).
 */

const filiais = require('../../../utils/filiais_usuario');
const turmas = require('./turmas');
const chamada = require('../../../services/pedagogia/chamada');

const A = 'pa';
const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');
const NOME_EMPRESA = (e) => `COALESCE(NULLIF(TRIM(${e}.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(${e}.NOME_FANTASIA), ''), ${e}.RAZAO_SOCIAL)`;
const EMPRESA = () => turmas.EMPRESA(banco(), 't');

// Situação da linha: presente, falta pendente (sem justificativa e sem reposição), justificada ou com reposição
const SITUACAO = `CASE WHEN ${A}.PRESENCA = 'True' THEN 'PRESENTE'
	WHEN r.ID_REPOSICAO IS NOT NULL AND r.PRESENCA = 'True' THEN 'REPOSTA'
	WHEN r.ID_REPOSICAO IS NOT NULL AND r.PRESENCA = 'False' THEN 'FALTOU_REPOSICAO'
	WHEN r.ID_REPOSICAO IS NOT NULL THEN 'REPOSICAO_AGENDADA'
	WHEN ${A}.FALTA_JUSTIFICADA = 'True' THEN 'JUSTIFICADA'
	ELSE 'FALTA' END`;
const SITUACOES = {
	FALTA: 'Falta sem justificativa', JUSTIFICADA: 'Falta justificada', REPOSICAO_AGENDADA: 'Reposição agendada',
	REPOSTA: 'Falta reposta', FALTOU_REPOSICAO: 'Faltou à reposição', PRESENTE: 'Presente',
};
const PRESENCA = `IF(${A}.PRESENCA = 'True', 'PRESENCAS', 'FALTAS')`;
const PRESENCAS = { FALTAS: 'Faltas', PRESENCAS: 'Presenças' };
const CONTATO = `IF(${A}.CONTATO_EFETUADO = 'S', 'S', 'N')`;
const DIAS_SEMANA = ['DOMINGO', 'SEGUNDA-FEIRA', 'TERCA-FEIRA', 'QUARTA-FEIRA', 'QUINTA-FEIRA', 'SEXTA-FEIRA', 'SABADO'];
const QUANDO = `TIMESTAMP(p.AULA_DATA, IFNULL(p.AULA_HORA, '00:00:00'))`;
const data = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;

const listaEmpresas = (consultar, PRI, cond) => consultar(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', ${NOME_EMPRESA('e')}) texto
	FROM ${PRI}.empresas e WHERE 1 = 1 ${cond} ORDER BY e.FILIAL`);

/** Telefone útil (sem os de preenchimento como "(00)0000-0000" ou "(  )    -"). */
const telefoneUtil = (t) => {
	const s = String(t || '').trim();
	const digitos = s.replace(/\D/g, '');
	return digitos.length >= 8 && !/^0+$/.test(digitos) ? s : '';
};
const telefones = (...lista) => [...new Set(lista.map(telefoneUtil).filter(Boolean))];

module.exports = {
	chave: 'presencas',
	tela: 'pedagogia_presencas',
	item: '1059',
	tabela: 'pauta_aula',
	pk: 'ID_CONTROLE',
	alias: A,
	nome: { singular: 'presença', plural: 'presenças', artigo: 'a' },
	somenteLeitura: true,
	SITUACOES,
	EMPRESA,
	telefones,

	preparar: (c) => turmas.preparar(c),

	joins: ({ PED, PRI, PUB }) => `JOIN ${PED}.pauta p ON p.ID_PAUTA = ${A}.LIG_ID_PAUTA AND p.SITUACAO_PAUTA = 'True'
		JOIN ${PED}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA
		LEFT JOIN ${PED}.curso tc ON tc.ID_CURSO = t.LIG_ID_CURSO
		LEFT JOIN ${PED}.disciplina d ON d.ID_DISCIPLINA = p.LIG_ID_DISCIPLINA
		LEFT JOIN ${PUB}.cad_vend v ON v.CODIGO = p.LIG_ID_PROFESSOR
		LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = ${A}.LIG_ID_ALUNO
		LEFT JOIN ${PRI}.cad_orca o ON o.CODIGO = ${A}.LIG_ID_CONTRATO
		LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = o.STATUS
		LEFT JOIN ${PUB}.cad_status sa ON sa.CODIGO = ${A}.LIG_ID_STATUS
		LEFT JOIN ${PED}.pauta_aula_reposicao r ON r.ID_REPOSICAO = (SELECT MAX(r2.ID_REPOSICAO) FROM ${PED}.pauta_aula_reposicao r2 WHERE r2.LIG_ID_PAUTA_AULA = ${A}.ID_CONTROLE)
		LEFT JOIN ${PUB}.cad_clie re ON re.CODIGO = o.CODIGO_RESPONSAVEL_FINANCEIRO AND o.CODIGO_RESPONSAVEL_FINANCEIRO <> ${A}.LIG_ID_ALUNO
		LEFT JOIN ${PRI}.empresas te ON te.FILIAL = ${EMPRESA()}`,
	restricao: (req) => filiais.condicao(req, EMPRESA()),

	select: () => `${A}.ID_CONTROLE codigo, p.ID_PAUTA pauta, DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data, TIME_FORMAT(p.AULA_HORA, '%H:%i') hora,
		${A}.LIG_ID_CONTRATO contrato, ${A}.LIG_ID_ALUNO aluno, IFNULL(c.NOME, '') nome_aluno,
		${SITUACAO} situacao, IFNULL(${A}.FALTA_JUSTIFICATIVA, '') justificativa, IFNULL(${A}.FALTAS_CONSECUTIVAS, 0) faltas_consecutivas,
		IFNULL(${A}.EVASAO, 'N') evasao, ${CONTATO} contato,
		r.ID_REPOSICAO reposicao, DATE_FORMAT(r.DATA_REPOSICAO, '%Y-%m-%d') data_reposicao,
		IFNULL(TRIM(sa.DESCRICAO), '') status_na_aula, IFNULL(sa.COR, 0) cor_status_na_aula,
		o.STATUS status, IFNULL(TRIM(st.DESCRICAO), '') status_contrato, IFNULL(st.COR, 0) cor_status,
		p.LIG_ID_TURMA turma, t.DESCRICAO nome_turma, t.LIG_ID_CURSO curso, IFNULL(tc.DESCRICAO, '') nome_curso,
		p.LIG_ID_DISCIPLINA disciplina, IFNULL(d.DESCRICAO, '') nome_disciplina, p.LIG_ID_PROFESSOR professor, IFNULL(v.NOME, '') nome_professor,
		${EMPRESA()} empresa, IFNULL(${NOME_EMPRESA('te')}, '') nome_empresa,
		c.CELULAR fone_cel, c.TELEFONE_RES fone_res, c.TELEFONE_COM fone_com, IFNULL(re.NOME, '') nome_responsavel,
		re.CELULAR fone_re_cel, re.TELEFONE_RES fone_re_res, re.TELEFONE_COM fone_re_com`,
	busca: { textos: ['c.NOME', 't.DESCRICAO', 'd.DESCRICAO', 'v.NOME', 'tc.DESCRICAO'], codigos: [`${A}.LIG_ID_CONTRATO`] },
	filtros: {
		presenca: (v) => (PRESENCAS[v] ? [`${PRESENCA} = :filtro_presenca`, { filtro_presenca: v }] : null),
		situacao: (v) => (SITUACOES[v] ? [`${SITUACAO} = :filtro_situacao`, { filtro_situacao: v }] : null),
		contato: (v) => (['S', 'N'].includes(v) ? [`${CONTATO} = :filtro_contato`, { filtro_contato: v }] : null),
		faltas_min: (v) => (/^\d+$/.test(v) && Number(v) > 0 ? [`IFNULL(${A}.FALTAS_CONSECUTIVAS, 0) >= :filtro_faltas_min`, { filtro_faltas_min: Number(v) }] : null),
		empresa: (v) => (/^\d+$/.test(v) ? [`${EMPRESA()} = :filtro_empresa`, { filtro_empresa: Number(v) }] : null),
		curso: (v) => (/^\d+$/.test(v) ? ['t.LIG_ID_CURSO = :filtro_curso', { filtro_curso: Number(v) }] : null),
		turma: (v) => (/^\d+$/.test(v) ? ['p.LIG_ID_TURMA = :filtro_turma', { filtro_turma: Number(v) }] : null),
		disciplina: (v) => (/^\d+$/.test(v) ? ['p.LIG_ID_DISCIPLINA = :filtro_disciplina', { filtro_disciplina: Number(v) }] : null),
		professor: (v) => (/^\d+$/.test(v) ? ['p.LIG_ID_PROFESSOR = :filtro_professor', { filtro_professor: Number(v) }] : null),
		status: (v) => (/^\d+$/.test(v) ? ['o.STATUS = :filtro_status', { filtro_status: Number(v) }] : null),
		data_de: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? ['p.AULA_DATA >= :filtro_data_de', { filtro_data_de: v }] : null),
		data_ate: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? ['p.AULA_DATA <= :filtro_data_ate', { filtro_data_ate: v }] : null),
		contrato: (v) => (/^\d+$/.test(v) ? [`${A}.LIG_ID_CONTRATO = :filtro_contrato`, { filtro_contrato: Number(v) }] : null),
		aluno: (v) => (/^\d+$/.test(v) ? [`${A}.LIG_ID_ALUNO = :filtro_aluno`, { filtro_aluno: Number(v) }] : null),
		pauta: (v) => (/^\d+$/.test(v) ? ['p.ID_PAUTA = :filtro_pauta', { filtro_pauta: Number(v) }] : null),
	},
	ordenacoes: {
		codigo: `${A}.ID_CONTROLE`, data: QUANDO, nome_aluno: 'c.NOME', contrato: `${A}.LIG_ID_CONTRATO`, situacao: 'situacao',
		faltas_consecutivas: `${A}.FALTAS_CONSECUTIVAS`, contato: 'contato', nome_turma: 't.DESCRICAO', nome_curso: 'nome_curso',
		nome_disciplina: 'nome_disciplina', nome_professor: 'nome_professor', status_na_aula: 'status_na_aula', status_contrato: 'status_contrato',
		nome_empresa: 'nome_empresa', nome_responsavel: 'nome_responsavel',
		// Aulas mais recentes primeiro e, no mesmo dia, os alunos em ordem alfabética
		data_desc: `TIMESTAMPDIFF(SECOND, ${QUANDO}, '2100-01-01 00:00:00') ASC, c.NOME`,
	},
	ordemPadrao: 'data_desc',

	campos: () => ({
		data: { rotulo: 'Data da aula', grupo: 'Aula', tipo: 'data', sql: data('p.AULA_DATA') },
		dia_semana: { rotulo: 'Dia da semana da aula', grupo: 'Aula', tipo: 'lista', valorTexto: true, sql: `UPPER(ELT(DAYOFWEEK(p.AULA_DATA), ${DIAS_SEMANA.map((d) => `'${d}'`).join(', ')}))` },
		get empresa() { return { rotulo: 'Empresa', grupo: 'Aula', tipo: 'lista', sql: EMPRESA() }; },
		curso: { rotulo: 'Curso', grupo: 'Aula', tipo: 'lista', sql: 't.LIG_ID_CURSO' },
		turma: { rotulo: 'Turma', grupo: 'Aula', tipo: 'lista', sql: 'p.LIG_ID_TURMA' },
		disciplina: { rotulo: 'Disciplina', grupo: 'Aula', tipo: 'lista', sql: 'p.LIG_ID_DISCIPLINA' },
		professor: { rotulo: 'Professor', grupo: 'Aula', tipo: 'lista', sql: 'p.LIG_ID_PROFESSOR' },
		situacao: { rotulo: 'Situação', grupo: 'Presença', tipo: 'lista', valorTexto: true, sql: SITUACAO },
		presente: { rotulo: 'Presente na aula', grupo: 'Presença', tipo: 'sn', sql: `IF(${A}.PRESENCA = 'True', 'S', 'N')` },
		justificada: { rotulo: 'Falta justificada', grupo: 'Presença', tipo: 'sn', sql: `IF(${A}.FALTA_JUSTIFICADA = 'True', 'S', 'N')` },
		justificativa: { rotulo: 'Justificativa da falta', grupo: 'Presença', tipo: 'texto', sql: `IFNULL(${A}.FALTA_JUSTIFICATIVA, '')` },
		com_reposicao: { rotulo: 'Com reposição', grupo: 'Presença', tipo: 'sn', sql: "IF(r.ID_REPOSICAO IS NULL, 'N', 'S')" },
		faltas_consecutivas: { rotulo: 'Faltas seguidas', grupo: 'Presença', tipo: 'numero', sql: `IFNULL(${A}.FALTAS_CONSECUTIVAS, 0)` },
		evasao: { rotulo: 'Em evasão', grupo: 'Presença', tipo: 'sn', sql: `IF(${A}.EVASAO = 'S', 'S', 'N')`, ajuda: 'Faltas seguidas no limite do parâmetro do Pedagógico.' },
		contato: { rotulo: 'Contato efetuado', grupo: 'Presença', tipo: 'sn', sql: CONTATO },
		contrato: { rotulo: 'Contrato', grupo: 'Aluno', tipo: 'numero', sql: `${A}.LIG_ID_CONTRATO` },
		nome_aluno: { rotulo: 'Nome do aluno', grupo: 'Aluno', tipo: 'texto', sql: "IFNULL(c.NOME, '')" },
		status_na_aula: { rotulo: 'Status do contrato na data da aula', grupo: 'Aluno', tipo: 'lista', sql: `${A}.LIG_ID_STATUS` },
		status: { rotulo: 'Status atual do contrato', grupo: 'Aluno', tipo: 'lista', sql: 'o.STATUS' },
	}),
	colunas: () => ({
		data: { rotulo: 'Aula', grupo: 'Aula', tipo: 'aula_quando', fixa: true, padrao: true, dado: 'data', ordem: 'data' },
		nome_aluno: { rotulo: 'Aluno', grupo: 'Aluno', tipo: 'aluno_contrato', fixa: true, padrao: true, dado: 'nome_aluno', ordem: 'nome_aluno' },
		nome_turma: { rotulo: 'Turma', grupo: 'Aula', tipo: 'turma_curso', padrao: true, dado: 'nome_turma', ordem: 'nome_turma' },
		nome_disciplina: { rotulo: 'Disciplina', grupo: 'Aula', tipo: 'texto', padrao: true, dado: 'nome_disciplina', ordem: 'nome_disciplina' },
		nome_professor: { rotulo: 'Professor', grupo: 'Aula', tipo: 'texto', padrao: true, dado: 'nome_professor', ordem: 'nome_professor' },
		situacao: { rotulo: 'Presença', grupo: 'Presença', tipo: 'situacao_presenca', padrao: true, dado: 'situacao', ordem: 'situacao' },
		faltas_consecutivas: { rotulo: 'Faltas seguidas', grupo: 'Presença', tipo: 'faltas_seguidas', padrao: true, dado: 'faltas_consecutivas', ordem: 'faltas_consecutivas' },
		status_contrato: { rotulo: 'Status atual', grupo: 'Aluno', tipo: 'status_cor', padrao: true, dado: 'status_contrato', ordem: 'status_contrato' },
		contato: { rotulo: 'Contato', grupo: 'Presença', tipo: 'contato_efetuado', padrao: true, dado: 'contato', ordem: 'contato' },
		status_na_aula: { rotulo: 'Status na data', grupo: 'Aluno', tipo: 'status_na_aula', dado: 'status_na_aula', ordem: 'status_na_aula' },
		justificativa: { rotulo: 'Justificativa', grupo: 'Presença', tipo: 'texto', dado: 'justificativa', ordem: 'situacao' },
		data_reposicao: { rotulo: 'Reposição', grupo: 'Presença', tipo: 'data', dado: 'data_reposicao', ordem: 'situacao' },
		telefone: { rotulo: 'Telefone do aluno', grupo: 'Aluno', tipo: 'texto', dado: 'telefone', ordem: 'nome_aluno' },
		nome_responsavel: { rotulo: 'Responsável financeiro', grupo: 'Aluno', tipo: 'responsavel', dado: 'nome_responsavel', ordem: 'nome_responsavel' },
		nome_curso: { rotulo: 'Curso', grupo: 'Aula', tipo: 'texto', dado: 'nome_curso', ordem: 'nome_curso' },
		nome_empresa: { rotulo: 'Empresa', grupo: 'Aula', tipo: 'texto', dado: 'nome_empresa', ordem: 'nome_empresa' },
	}),
	atalhos: [
		{ nome: 'Faltas sem justificativa e sem contato', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['FALTA'] }, { campo: 'contato', operador: 'nao' }] } },
		{ nome: 'Alunos em evasão', definicao: { op: 'E', itens: [{ campo: 'evasao', operador: 'sim' }] } },
		{ nome: 'Faltaram à reposição', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['FALTOU_REPOSICAO'] }] } },
	],

	/** Listas da tela: empresas liberadas, cursos, turmas, disciplinas, professores das aulas e status de contrato. */
	async opcoes({ consultar, PED, PRI, PUB }, req) {
		await turmas.preparar({ consultar, PED });
		const empresaTurma = turmas.EMPRESA(PED, 't');
		const [empresas, cursos, listaTurmas, disciplinas, professores, status] = await Promise.all([
			listaEmpresas(consultar, PRI, await filiais.condicao(req, 'e.FILIAL')),
			consultar(`SELECT ID_CURSO valor, DESCRICAO texto FROM ${PED}.curso ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT t.ID_TURMA valor, t.DESCRICAO texto, t.LIG_ID_CURSO curso, ${empresaTurma} empresa FROM ${PED}.turma t
				WHERE 1 = 1 ${await filiais.condicao(req, empresaTurma)} ORDER BY t.DESCRICAO`).catch(() => []),
			consultar(`SELECT d.ID_DISCIPLINA valor, d.DESCRICAO texto FROM ${PED}.disciplina d ORDER BY d.DESCRICAO`).catch(() => []),
			consultar(`SELECT DISTINCT v.CODIGO valor, v.NOME texto FROM ${PED}.pauta p JOIN ${PUB}.cad_vend v ON v.CODIGO = p.LIG_ID_PROFESSOR
				WHERE p.SITUACAO_PAUTA = 'True' ORDER BY v.NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto, IFNULL(COR, 0) cor FROM ${PUB}.cad_status
				WHERE MOSTRAR_PAUTA = 'True' OR CODIGO IN (SELECT DISTINCT LIG_ID_STATUS FROM ${PED}.pauta_aula WHERE LIG_ID_STATUS > 0) ORDER BY DESCRICAO`).catch(() => []),
		]);
		const lista = (o) => Object.entries(o).map(([valor, texto]) => ({ valor, texto }));
		return { empresas, cursos, turmas: listaTurmas, disciplinas, professores, status, situacoes: lista(SITUACOES), presencas: lista(PRESENCAS) };
	},
	async opcoesFiltro(c, req) {
		const o = await module.exports.opcoes(c, req);
		const lista = (l) => l.map((x) => ({ valor: String(x.valor), texto: x.texto }));
		return {
			empresa: lista(o.empresas), curso: lista(o.cursos), turma: lista(o.turmas), disciplina: lista(o.disciplinas), professor: lista(o.professores),
			status: lista(o.status), status_na_aula: lista(o.status), situacao: o.situacoes,
			dia_semana: DIAS_SEMANA.map((d) => ({ valor: d, texto: turmas.ROTULO_DIA[d] })),
		};
	},

	/** Telefones úteis do aluno e do responsável financeiro (sem os de preenchimento), em texto. */
	linha(r) {
		r.telefone = telefones(r.fone_cel, r.fone_res, r.fone_com).join(' / ');
		r.telefone_responsavel = telefones(r.fone_re_cel, r.fone_re_res, r.fone_re_com).join(' / ');
		['fone_cel', 'fone_res', 'fone_com', 'fone_re_cel', 'fone_re_res', 'fone_re_com'].forEach((k) => delete r[k]);
		return r;
	},

	detalhar(r) {
		['pauta', 'contrato', 'aluno', 'turma', 'curso', 'disciplina', 'professor', 'empresa', 'status', 'faltas_consecutivas', 'reposicao']
			.forEach((k) => { r[k] = r[k] === null ? null : Number(r[k]) || 0; });
		module.exports.linha(r);
	},

	/**
	 * Prévia: os contatos (aluno, pai/mãe, cônjuge e responsável financeiro do contrato, como as abas do desktop), os
	 * conteúdos da aula, a reposição da própria linha (o desktop ligava pela aula inteira) e as últimas faltas do contrato.
	 */
	async resumo(r, { consultar, PED, PRI, PUB }) {
		const [[extra], conteudos, faltas] = await Promise.all([
			consultar(`SELECT IFNULL(c.TELEFONE_RES, '') telefone_res, IFNULL(c.TELEFONE_COM, '') telefone_com, IFNULL(c.CELULAR, '') celular, IFNULL(c.EMAIL, '') email,
				TRIM(CONCAT_WS(' / ', NULLIF(TRIM(c.PAI), ''), NULLIF(TRIM(c.MAE), ''))) pais, IFNULL(c.TELEFONE_PAI_MAE, '') telefone_pais,
				IFNULL(TRIM(c.CONJUGE), '') conjuge, IFNULL(c.TELEFONE_COM_CONJUGE, '') telefone_conjuge,
				o.CODIGO_RESPONSAVEL_FINANCEIRO responsavel, IFNULL(re.NOME, '') nome_responsavel, IFNULL(re.TELEFONE_RES, '') res_telefone_res,
				IFNULL(re.TELEFONE_COM, '') res_telefone_com, IFNULL(re.CELULAR, '') res_celular, IFNULL(re.EMAIL, '') res_email,
				r.TIPO_REPOSICAO tipo_reposicao, TIME_FORMAT(r.HORA_INICIO, '%H:%i') hora_reposicao, IFNULL(tr.DESCRICAO, '') turma_reposicao,
				IFNULL(r.JUSTIFICATIVA, '') obs_reposicao
				FROM ${PED}.pauta_aula ${A}
				LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = ${A}.LIG_ID_ALUNO
				LEFT JOIN ${PRI}.cad_orca o ON o.CODIGO = ${A}.LIG_ID_CONTRATO
				LEFT JOIN ${PUB}.cad_clie re ON re.CODIGO = o.CODIGO_RESPONSAVEL_FINANCEIRO AND o.CODIGO_RESPONSAVEL_FINANCEIRO <> ${A}.LIG_ID_ALUNO
				LEFT JOIN ${PED}.pauta_aula_reposicao r ON r.ID_REPOSICAO = :reposicao
				LEFT JOIN ${PED}.turma tr ON tr.ID_TURMA = r.LIG_ID_TURMA
				WHERE ${A}.ID_CONTROLE = :codigo`, { codigo: r.codigo, reposicao: r.reposicao || 0 }).catch(() => [{}]),
			consultar(`SELECT ac.DESCRICAO descricao, a.DESCRICAO aula FROM ${PED}.pauta_conteudo pc
				JOIN ${PED}.aula_conteudo ac ON ac.ID_CONTEUDO = pc.LIG_ID_CONTEUDO JOIN ${PED}.aula a ON a.ID_AULA = ac.LIG_ID_AULA
				WHERE pc.LIG_ID_PAUTA = :pauta ORDER BY a.PRIORIDADE, ac.PRIORIDADE`, { pauta: r.pauta }).catch(() => []),
			consultar(`SELECT x.ID_CONTROLE controle, DATE_FORMAT(px.AULA_DATA, '%Y-%m-%d') data, IFNULL(dx.DESCRICAO, '') disciplina,
				CASE WHEN rx.ID_REPOSICAO IS NOT NULL AND rx.PRESENCA = 'True' THEN 'REPOSTA' WHEN rx.ID_REPOSICAO IS NOT NULL AND rx.PRESENCA = 'False' THEN 'FALTOU_REPOSICAO'
					WHEN rx.ID_REPOSICAO IS NOT NULL THEN 'REPOSICAO_AGENDADA' WHEN x.FALTA_JUSTIFICADA = 'True' THEN 'JUSTIFICADA' ELSE 'FALTA' END situacao
				FROM ${PED}.pauta_aula x JOIN ${PED}.pauta px ON px.ID_PAUTA = x.LIG_ID_PAUTA AND px.SITUACAO_PAUTA = 'True'
				LEFT JOIN ${PED}.disciplina dx ON dx.ID_DISCIPLINA = px.LIG_ID_DISCIPLINA
				LEFT JOIN ${PED}.pauta_aula_reposicao rx ON rx.ID_REPOSICAO = (SELECT MAX(r3.ID_REPOSICAO) FROM ${PED}.pauta_aula_reposicao r3 WHERE r3.LIG_ID_PAUTA_AULA = x.ID_CONTROLE)
				WHERE x.LIG_ID_CONTRATO = :contrato AND IFNULL(x.PRESENCA, 'False') <> 'True'
				ORDER BY px.AULA_DATA DESC, px.AULA_HORA DESC LIMIT 6`, { contrato: r.contrato }).catch(() => []),
		]);
		const e = extra || {};
		const contatos = [{ quem: 'Aluno', nome: r.nome_aluno, telefones: telefones(e.celular, e.telefone_res, e.telefone_com), email: String(e.email || '').trim() }];
		if (e.pais || telefoneUtil(e.telefone_pais)) contatos.push({ quem: 'Pai / mãe', nome: e.pais, telefones: telefones(e.telefone_pais), email: '' });
		if (e.conjuge || telefoneUtil(e.telefone_conjuge)) contatos.push({ quem: 'Cônjuge', nome: e.conjuge, telefones: telefones(e.telefone_conjuge), email: '' });
		if (e.nome_responsavel) {
			contatos.push({ quem: 'Responsável financeiro', nome: e.nome_responsavel, telefones: telefones(e.res_celular, e.res_telefone_res, e.res_telefone_com), email: String(e.res_email || '').trim() });
		}
		return {
			...r,
			contatos,
			reposicao_detalhe: r.reposicao ? {
				tipo: Number(e.tipo_reposicao) === 1 ? 'OUTRA_TURMA' : 'DIA_ESPECIAL', data: r.data_reposicao, hora: e.hora_reposicao || '',
				turma: e.turma_reposicao || '', observacao: chamada.rtfParaTexto(e.obs_reposicao || ''),
			} : null,
			conteudos,
			ultimas_faltas: faltas.filter((f) => Number(f.controle) !== Number(r.codigo)).slice(0, 5),
		};
	},

	montar() { throw Object.assign(new Error('A presença é lançada pela chamada da aula'), { status: 422 }); },
	usos: () => [],
	semUso: '',
	rotulos: {},
	paraLog: (r) => r,
	descricao: (r) => `${r.nome_aluno} - ${r.data}`,
};
