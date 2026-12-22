/*
 * Pedagogia > Turmas (tabela turma do banco da Pedagogia, com os horários semanais em turma_horario). Regras do desktop
 * (u_cadastroturma.pas, u_dm_turma.pas, u_consultaturma.pas, u_dm_pauta.pas) e as decisões de 20/12/2026:
 *   - nome obrigatório (até 100) e único em todas as empresas, sem diferenciar maiúsculas (UNQ_TURMA_DESCRICAO);
 *   - empresa obrigatória e liberada ao usuário (coluna LIG_ID_EMPRESA do script_pedagogia_turmas.sql; turma gravada
 *     pelo desktop, sem a coluna preenchida, vale pela empresa da sala dos horários); as salas dos horários são da
 *     empresa da turma;
 *   - curso obrigatório; pacote do curso (curso_pacote) quando o curso tem pacotes; data de início obrigatória;
 *     capacidade de alunos (0 = sem limite); "Permitir matrículas" gravado como 'True'/'False'; observações livres;
 *   - status: na inclusão vale o status inicial do parâmetro da empresa (Parâmetros da empresa > Pedagógico); escolher
 *     outro, ou trocar o status depois, exige a permissão 182.01 (Permissao Alterar Status Pedagogico);
 *   - ao menos um horário (dia da semana, início, fim, sala, professor e sub-pacote opcional);
 *   - ao incluir, e ao alterar a data de início, o curso, o pacote ou os horários, as pré-pautas automáticas são geradas
 *     de novo na mesma transação (services/pedagogia/pre_pauta.js) e o término passa a ser a data da última aula;
 *   - conflito de sala ou professor com outra turma em andamento é só um aviso (avisos na resposta), não bloqueia.
 * Gatilhos do desktop no banco da Pedagogia: TRI_PAUTA_DELETE_02 (excluir um horário apaga TODAS as pautas da turma,
 * inclusive as lançadas e a chamada) e TRI_PAUTA_DELETE_01 (trocar o curso ou a data de início faz o mesmo). Por isso os
 * horários são gravados no lugar (alterados pelo código) e, com aula lançada, com chamada ou manual, não dá para remover
 * horário nem trocar o curso ou a data de início (422 com a explicação).
 * Exclusão: só a turma sem pauta lançada, sem alunos, sem avaliações, sem reposições e sem turmas criadas a partir dela;
 * as pré-pautas automáticas, os horários e os feriados da própria turma saem junto. Com uso, 409 com os vínculos.
 * Código da turma no "SAXWeb" (integração antiga do desktop): no formulário só com a integração ativa; mantido quando não vem.
 */

const filiais = require('../../../utils/filiais_usuario');
const helper = require('../../../utils/helper.util');
const prePauta = require('../../../services/pedagogia/pre_pauta');

const T = 't';
const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');
// Datas como texto AAAA-MM-DD (o formulário e a comparação do que mudou usam o texto)
const data = (coluna) => `DATE_FORMAT(NULLIF(${T}.${coluna}, '0000-00-00'), '%Y-%m-%d')`;
const NOME_EMPRESA = (e) => `COALESCE(NULLIF(TRIM(${e}.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(${e}.NOME_FANTASIA), ''), ${e}.RAZAO_SOCIAL)`;

// A coluna LIG_ID_EMPRESA vem do script_pedagogia_turmas.sql; sem ela (ou nula, turma do desktop) vale a empresa da sala
const comColuna = new Map();
const EMPRESA_SALA = (PED, t = T) => `(SELECT MIN(se.LIG_ID_EMPRESA) FROM ${PED}.turma_horario sh JOIN ${PED}.sala se ON se.ID_SALA = sh.LIG_ID_SALA
	WHERE sh.LIG_ID_TURMA = ${t}.ID_TURMA AND se.LIG_ID_EMPRESA > 0)`;
const EMPRESA = (PED, t = T) => (comColuna.get(String(PED)) ? `COALESCE(NULLIF(${t}.LIG_ID_EMPRESA, 0), ${EMPRESA_SALA(PED, t)})` : EMPRESA_SALA(PED, t));

// Contagens
const ALUNOS = (PED) => `(SELECT COUNT(*) FROM ${PED}.contrato_turma ct WHERE ct.LIG_ID_TURMA_ORIGEM = ${T}.ID_TURMA AND ct.SITUACAO = 'True')`;
const AULAS_PREVISTAS = (PED) => `(SELECT COUNT(*) FROM ${PED}.pauta p WHERE p.LIG_ID_TURMA = ${T}.ID_TURMA)`;
const AULAS_LANCADAS = (PED) => `(SELECT COUNT(*) FROM ${PED}.pauta p WHERE p.LIG_ID_TURMA = ${T}.ID_TURMA AND p.SITUACAO_PAUTA = 'True')`;
const PROXIMA_AULA = (PED) => `(SELECT DATE_FORMAT(MIN(p.AULA_DATA), '%Y-%m-%d') FROM ${PED}.pauta p WHERE p.LIG_ID_TURMA = ${T}.ID_TURMA AND p.SITUACAO_PAUTA <> 'True' AND p.AULA_DATA >= CURDATE())`;
const MINUTOS_SEMANA = (PED) => `(SELECT COALESCE(ROUND(SUM(GREATEST(TIME_TO_SEC(TIMEDIFF(h.HORA_FINAL, h.HORA_INICIAL)), 0)) / 60), 0)
	FROM ${PED}.turma_horario h WHERE h.LIG_ID_TURMA = ${T}.ID_TURMA)`;
const PROFESSORES = (PED, PUB) => `(SELECT GROUP_CONCAT(DISTINCT v.NOME ORDER BY v.NOME SEPARATOR ', ') FROM ${PED}.turma_horario h
	JOIN ${PUB}.cad_vend v ON v.CODIGO = h.LIG_ID_PROFESSOR WHERE h.LIG_ID_TURMA = ${T}.ID_TURMA)`;
const SALAS = (PED) => `(SELECT GROUP_CONCAT(DISTINCT s.DESCRICAO ORDER BY s.DESCRICAO SEPARATOR ', ') FROM ${PED}.turma_horario h
	JOIN ${PED}.sala s ON s.ID_SALA = h.LIG_ID_SALA WHERE h.LIG_ID_TURMA = ${T}.ID_TURMA)`;
const DIAS_TEXTO = (PED) => `(SELECT GROUP_CONCAT(DISTINCT h.DIA_SEMANA ORDER BY FIELD(UPPER(h.DIA_SEMANA), ${prePauta.DIAS.map((d) => `'${d}'`).join(', ')}) SEPARATOR ', ')
	FROM ${PED}.turma_horario h WHERE h.LIG_ID_TURMA = ${T}.ID_TURMA)`;
// Situação pelo calendário: a iniciar, em andamento ou encerrada
const ANDAMENTO = `CASE WHEN ${T}.DATA_INICIO > CURDATE() THEN 'A_INICIAR'
	WHEN ${T}.DATA_TERMINO IS NOT NULL AND ${T}.DATA_TERMINO <> '0000-00-00' AND ${T}.DATA_TERMINO < CURDATE() THEN 'ENCERRADA' ELSE 'EM_ANDAMENTO' END`;
const ANDAMENTOS = { A_INICIAR: 'A iniciar', EM_ANDAMENTO: 'Em andamento', ENCERRADA: 'Encerrada' };

const ROTULO_DIA = {
	DOMINGO: 'Domingo', 'SEGUNDA-FEIRA': 'Segunda-feira', 'TERCA-FEIRA': 'Terça-feira', 'QUARTA-FEIRA': 'Quarta-feira',
	'QUINTA-FEIRA': 'Quinta-feira', 'SEXTA-FEIRA': 'Sexta-feira', SABADO: 'Sábado',
};

const usos = ({ PED }) => [
	{ nome: 'pauta(s) lançada(s), com chamada ou manual(is)', sql: `SELECT COUNT(*) qtd FROM ${PED}.pauta p WHERE p.LIG_ID_TURMA = :codigo AND ${prePauta.MANTIDA('p', PED)}` },
	{ nome: 'aluno(s) (ativos, removidos ou transferidos)', sql: `SELECT COUNT(*) qtd FROM ${PED}.contrato_turma WHERE LIG_ID_TURMA_ORIGEM = :codigo OR LIG_ID_TURMA_DESTINO = :codigo` },
	{ nome: 'avaliação(ões) da turma', sql: `SELECT COUNT(*) qtd FROM ${PED}.avaliacoes WHERE LIG_ID_TURMA = :codigo` },
	{ nome: 'avaliação(ões) de aluno', sql: `SELECT COUNT(*) qtd FROM ${PED}.avaliacao WHERE LIG_ID_TURMA = :codigo` },
	{ nome: 'nota(s) de avaliação', sql: `SELECT COUNT(*) qtd FROM ${PED}.avaliacao_rel WHERE LIG_ID_TURMA = :codigo` },
	{ nome: 'reposição(ões) de aula', sql: `SELECT COUNT(*) qtd FROM ${PED}.pauta_aula_reposicao WHERE LIG_ID_TURMA = :codigo` },
	{ nome: 'turma(s) criada(s) a partir desta', sql: `SELECT COUNT(*) qtd FROM ${PED}.turma WHERE TURMA_ORIGEM_ID = :codigo` },
];

const listaEmpresas = (consultar, PRI, cond) => consultar(`SELECT e.FILIAL valor,
	CONCAT(e.FILIAL, ' - ', ${NOME_EMPRESA('e')}, IF(TRIM(IFNULL(e.CIDADE, '')) <> '', CONCAT(' (', TRIM(e.CIDADE), IF(TRIM(IFNULL(e.ESTADO, '')) <> '', CONCAT('/', TRIM(e.ESTADO)), ''), ')'), '')) texto
	FROM ${PRI}.empresas e WHERE 1 = 1 ${cond} ORDER BY e.FILIAL`);

/** Status que o desktop oferece para turma (cad_status com "Mostrar em turma"). */
// (mais os status já gravados em turmas, para a turma antiga continuar com o dela)
const listaStatus = (consultar, PUB, PED) => consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto, COR cor,
	IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo, IF(NAO_EXIBIR_TURMA_CONSULTA = 'True', 'S', 'N') oculto,
	IF(MOSTRAR_TURMA = 'True', 'S', 'N') de_turma
	FROM ${PUB}.cad_status WHERE MOSTRAR_TURMA = 'True' OR CODIGO IN (SELECT DISTINCT LIG_ID_STATUS FROM ${PED}.turma) ORDER BY DESCRICAO`).catch(() => []);

/** Status inicial do parâmetro da empresa (Parâmetros da empresa > Pedagógico, LIG_ID_STATUS_TURMA01). */
async function statusInicial(consultar, PED, empresa) {
	if (!empresa) return 0;
	const [linha] = await consultar(`SELECT LIG_ID_STATUS_TURMA01 status FROM ${PED}.parametro WHERE LIG_ID_EMPRESA = :empresa ORDER BY ID_PARAMETRO LIMIT 1`, { empresa }).catch(() => []);
	return Number(linha && linha.status) || 0;
}

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const horaValida = (t) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(String(t || '').trim()) && Number(String(t).split(':')[0]) < 24 && Number(String(t).split(':')[1]) < 60;
const dataValida = (t) => /^\d{4}-\d{2}-\d{2}$/.test(String(t || '')) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`));
const dataBr = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('/') : '');

// O que muda a pré-pauta: data de início, curso, pacote e os horários (dia, hora, professor e sub-pacote)
const assinaturaHorarios = (lista) => (lista || [])
	.map((h) => [String(h.dia).toUpperCase(), String(h.inicio).slice(0, 5), String(h.fim).slice(0, 5), Number(h.professor) || 0, Number(h.subpacote) || 0].join('|'))
	.sort().join(';');

/**
 * Conflitos de sala e de professor dos horários com outras turmas em andamento (aviso, não bloqueia). Também usado pela
 * rota POST /turma/conflitos, antes de gravar.
 */
async function conflitos({ consultar, PED, PUB }, horarios, turmaAtual = 0) {
	const avisos = [];
	const validos = (horarios || []).filter((h) => prePauta.DIAS.includes(String(h.dia || '').toUpperCase()) && horaValida(h.inicio) && horaValida(h.fim));
	for (const h of validos) {
		const linhas = await consultar(`SELECT t.ID_TURMA turma, t.DESCRICAO nome_turma, h.LIG_ID_SALA sala, h.LIG_ID_PROFESSOR professor,
			IFNULL(s.DESCRICAO, '') nome_sala, IFNULL(v.NOME, '') nome_professor,
			TIME_FORMAT(h.HORA_INICIAL, '%H:%i') inicio, TIME_FORMAT(h.HORA_FINAL, '%H:%i') fim
			FROM ${PED}.turma_horario h JOIN ${PED}.turma t ON t.ID_TURMA = h.LIG_ID_TURMA
			LEFT JOIN ${PED}.sala s ON s.ID_SALA = h.LIG_ID_SALA LEFT JOIN ${PUB}.cad_vend v ON v.CODIGO = h.LIG_ID_PROFESSOR
			WHERE t.ID_TURMA <> :turma AND UPPER(h.DIA_SEMANA) = :dia AND h.HORA_INICIAL < :fim AND h.HORA_FINAL > :inicio
			  AND (h.LIG_ID_SALA = :sala OR h.LIG_ID_PROFESSOR = :professor)
			  AND (t.DATA_TERMINO IS NULL OR t.DATA_TERMINO = '0000-00-00' OR t.DATA_TERMINO >= CURDATE())
			LIMIT 10`, { turma: Number(turmaAtual) || 0, dia: String(h.dia).toUpperCase(), inicio: h.inicio, fim: h.fim, sala: Number(h.sala) || -1, professor: Number(h.professor) || -1 }).catch(() => []);
		for (const l of linhas) {
			const quando = `${ROTULO_DIA[String(h.dia).toUpperCase()]} das ${l.inicio} às ${l.fim}`;
			if (Number(l.sala) === Number(h.sala)) avisos.push(`A sala ${l.nome_sala} já está na turma ${l.nome_turma} (${quando})`);
			if (Number(l.professor) === Number(h.professor)) avisos.push(`O professor ${l.nome_professor} já está na turma ${l.nome_turma} (${quando})`);
		}
	}
	return [...new Set(avisos)];
}

module.exports = {
	chave: 'turmas',
	tela: 'pedagogia_turmas',
	item: '434',
	tabela: 'turma',
	pk: 'ID_TURMA',
	alias: T,
	nome: { singular: 'turma', plural: 'turmas', artigo: 'a' },
	datas: { cadastro: 'DATA_CADASTRO', alteracao: 'DATA_ALTERACAO' },
	semUso: 'desmarque-a e exclua as demais, ou mude o status da turma (ela continua nas pautas, contratos e avaliações que já a usam)',
	ROTULO_DIA,
	ANDAMENTOS,
	EMPRESA,
	conflitos,
	statusInicial,

	/** A base tem a coluna da empresa da turma (script_pedagogia_turmas.sql)? Conferido uma vez por banco. */
	async preparar({ consultar, PED }) {
		// Chave: o nome do banco (PED é um objeto novo a cada chamada)
		if (comColuna.has(String(PED))) return;
		const linhas = await consultar(`SHOW COLUMNS FROM ${PED}.turma LIKE 'LIG_ID_EMPRESA'`);
		comColuna.set(String(PED), linhas.length > 0);
	},
	temColunaEmpresa: (PED) => !!comColuna.get(PED),

	joins: ({ PED, PRI, PUB }) => `LEFT JOIN ${PED}.curso tc ON tc.ID_CURSO = ${T}.LIG_ID_CURSO
		LEFT JOIN ${PED}.pacote tp ON tp.ID_PACOTE = ${T}.LIG_ID_PACOTE
		LEFT JOIN ${PUB}.cad_status ts ON ts.CODIGO = ${T}.LIG_ID_STATUS
		LEFT JOIN ${PRI}.empresas te ON te.FILIAL = ${EMPRESA(PED)}`,
	restricao: (req) => filiais.condicao(req, EMPRESA(banco())),

	select: ({ PED, PUB }) => `${T}.ID_TURMA codigo, ${T}.DESCRICAO descricao, ${EMPRESA(PED)} empresa, IFNULL(${NOME_EMPRESA('te')}, '') nome_empresa,
		${T}.LIG_ID_CURSO curso, IFNULL(tc.DESCRICAO, '') nome_curso, IFNULL(tc.SIGLA, '') sigla_curso,
		${T}.LIG_ID_PACOTE pacote, IF(${T}.LIG_ID_PACOTE = 0, '', IFNULL(tp.DESCRICAO, '')) nome_pacote,
		${T}.LIG_ID_STATUS status, IFNULL(TRIM(ts.DESCRICAO), '') nome_status, IFNULL(ts.COR, 0) cor_status, IF(ts.NAO_EXIBIR_TURMA_CONSULTA = 'True', 'S', 'N') status_oculto,
		${T}.CAPACIDADE_ALUNO capacidade, IF(${T}.PERMITIR_MATRICULA = 'False', 'N', 'S') permitir_matricula,
		${data('DATA_INICIO')} data_inicio, ${data('DATA_TERMINO')} data_termino, IFNULL(${T}.OBS, '') obs, ${T}.id_saxweb id_saxweb,
		${T}.TURMA_ORIGEM_ID turma_origem, ${data('DATA_CADASTRO')} data_cadastro, ${data('DATA_ALTERACAO')} data_alteracao,
		${ANDAMENTO} andamento, ${ALUNOS(PED)} qtd_alunos, ${AULAS_PREVISTAS(PED)} qtd_aulas, ${AULAS_LANCADAS(PED)} qtd_lancadas,
		${PROXIMA_AULA(PED)} proxima_aula, ${MINUTOS_SEMANA(PED)} minutos_semana, IFNULL(${DIAS_TEXTO(PED)}, '') dias, IFNULL(${PROFESSORES(PED, PUB)}, '') professores`,
	busca: { textos: [`${T}.DESCRICAO`, 'tc.DESCRICAO', 'tc.SIGLA', `${T}.OBS`], codigos: [`${T}.ID_TURMA`] },
	filtros: {
		empresa: (v) => (/^\d+$/.test(v) ? [`${EMPRESA(banco())} = :filtro_empresa`, { filtro_empresa: Number(v) }] : null),
		curso: (v) => (/^\d+$/.test(v) ? [`${T}.LIG_ID_CURSO = :filtro_curso`, { filtro_curso: Number(v) }] : null),
		status: (v) => (/^\d+$/.test(v) ? [`${T}.LIG_ID_STATUS = :filtro_status`, { filtro_status: Number(v) }] : null),
		andamento: (v) => (ANDAMENTOS[v] ? [`${ANDAMENTO} = :filtro_andamento`, { filtro_andamento: v }] : null),
		// Como a consulta padrão do desktop: sem as turmas de status "não exibir na consulta de turmas" (ocultos=S mostra)
		ocultos: (v) => (v === 'S' ? null : [`IFNULL(ts.NAO_EXIBIR_TURMA_CONSULTA, 'False') <> 'True'`]),
		professor: (v) => (/^\d+$/.test(v) ? [`EXISTS (SELECT 1 FROM ${banco()}.turma_horario fh WHERE fh.LIG_ID_TURMA = ${T}.ID_TURMA AND fh.LIG_ID_PROFESSOR = :filtro_professor)`, { filtro_professor: Number(v) }] : null),
		sala: (v) => (/^\d+$/.test(v) ? [`EXISTS (SELECT 1 FROM ${banco()}.turma_horario fh WHERE fh.LIG_ID_TURMA = ${T}.ID_TURMA AND fh.LIG_ID_SALA = :filtro_sala)`, { filtro_sala: Number(v) }] : null),
	},
	ordenacoes: {
		codigo: `${T}.ID_TURMA`, descricao: `${T}.DESCRICAO`, nome_empresa: 'nome_empresa', nome_curso: 'nome_curso', nome_pacote: 'nome_pacote',
		nome_status: 'nome_status', capacidade: `${T}.CAPACIDADE_ALUNO`, data_inicio: `${T}.DATA_INICIO`, data_termino: `${T}.DATA_TERMINO`,
		andamento: 'andamento', qtd_alunos: 'qtd_alunos', qtd_aulas: 'qtd_aulas', qtd_lancadas: 'qtd_lancadas', proxima_aula: 'proxima_aula',
		minutos_semana: 'minutos_semana', permitir_matricula: 'permitir_matricula', obs: `${T}.OBS`,
		data_cadastro: `${T}.DATA_CADASTRO`, data_alteracao: `${T}.DATA_ALTERACAO`,
		// As que começam por último primeiro (crescente na distância até 2100)
		data_inicio_desc: `DATEDIFF('2100-01-01', ${T}.DATA_INICIO)`,
	},
	ordemPadrao: 'data_inicio_desc',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.ID_TURMA` },
		descricao: { rotulo: 'Nome da turma', grupo: 'Identificação', tipo: 'texto', sql: `${T}.DESCRICAO` },
		get empresa() { return { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: EMPRESA(banco()) }; },
		curso: { rotulo: 'Curso', grupo: 'Curso', tipo: 'lista', sql: `${T}.LIG_ID_CURSO` },
		pacote: { rotulo: 'Pacote', grupo: 'Curso', tipo: 'lista', sql: `${T}.LIG_ID_PACOTE` },
		status: { rotulo: 'Status', grupo: 'Identificação', tipo: 'lista', sql: `${T}.LIG_ID_STATUS` },
		andamento: { rotulo: 'Andamento', grupo: 'Datas', tipo: 'lista', valorTexto: true, sql: ANDAMENTO },
		capacidade: { rotulo: 'Capacidade de alunos', grupo: 'Alunos', tipo: 'numero', sql: `${T}.CAPACIDADE_ALUNO` },
		permitir_matricula: { rotulo: 'Permite matrículas', grupo: 'Alunos', tipo: 'sn', sql: `IF(${T}.PERMITIR_MATRICULA = 'False', 'N', 'S')` },
		get qtd_alunos() { return { rotulo: 'Alunos ativos', grupo: 'Alunos', tipo: 'numero', sql: ALUNOS(banco()) }; },
		get vagas() { return { rotulo: 'Vagas livres', grupo: 'Alunos', tipo: 'numero', sql: `IF(${T}.CAPACIDADE_ALUNO > 0, ${T}.CAPACIDADE_ALUNO - ${ALUNOS(banco())}, NULL)`, ajuda: 'Capacidade menos os alunos ativos (turma sem capacidade fica vazia).' }; },
		data_inicio: { rotulo: 'Data de início', grupo: 'Datas', tipo: 'data', sql: data('DATA_INICIO') },
		data_termino: { rotulo: 'Data de término', grupo: 'Datas', tipo: 'data', sql: data('DATA_TERMINO') },
		get proxima_aula() { return { rotulo: 'Próxima aula', grupo: 'Datas', tipo: 'data', sql: PROXIMA_AULA(banco()) }; },
		get qtd_aulas() { return { rotulo: 'Aulas previstas', grupo: 'Aulas', tipo: 'numero', sql: AULAS_PREVISTAS(banco()) }; },
		get qtd_lancadas() { return { rotulo: 'Aulas lançadas', grupo: 'Aulas', tipo: 'numero', sql: AULAS_LANCADAS(banco()) }; },
		get minutos_semana() { return { rotulo: 'Horas por semana (minutos)', grupo: 'Aulas', tipo: 'numero', sql: MINUTOS_SEMANA(banco()), ajuda: 'Soma dos horários semanais, em minutos (60 = 1 hora).' }; },
		get professor() {
			return {
				rotulo: 'Professor', grupo: 'Horários', tipo: 'lista',
				sql: `(SELECT GROUP_CONCAT(DISTINCT x.LIG_ID_PROFESSOR) FROM ${banco()}.turma_horario x WHERE x.LIG_ID_TURMA = ${T}.ID_TURMA)`,
				semValor: `NOT EXISTS (SELECT 1 FROM ${banco()}.turma_horario x WHERE x.LIG_ID_TURMA = ${T}.ID_TURMA)`,
				emLista: (valores) => `EXISTS (SELECT 1 FROM ${banco()}.turma_horario x WHERE x.LIG_ID_TURMA = ${T}.ID_TURMA AND x.LIG_ID_PROFESSOR IN (${valores}))`,
			};
		},
		get sala() {
			return {
				rotulo: 'Sala', grupo: 'Horários', tipo: 'lista',
				sql: `(SELECT GROUP_CONCAT(DISTINCT x.LIG_ID_SALA) FROM ${banco()}.turma_horario x WHERE x.LIG_ID_TURMA = ${T}.ID_TURMA)`,
				semValor: `NOT EXISTS (SELECT 1 FROM ${banco()}.turma_horario x WHERE x.LIG_ID_TURMA = ${T}.ID_TURMA)`,
				emLista: (valores) => `EXISTS (SELECT 1 FROM ${banco()}.turma_horario x WHERE x.LIG_ID_TURMA = ${T}.ID_TURMA AND x.LIG_ID_SALA IN (${valores}))`,
			};
		},
		get dia_semana() {
			return {
				rotulo: 'Dia da semana com aula', grupo: 'Horários', tipo: 'lista', valorTexto: true,
				sql: `(SELECT GROUP_CONCAT(DISTINCT UPPER(x.DIA_SEMANA)) FROM ${banco()}.turma_horario x WHERE x.LIG_ID_TURMA = ${T}.ID_TURMA)`,
				semValor: `NOT EXISTS (SELECT 1 FROM ${banco()}.turma_horario x WHERE x.LIG_ID_TURMA = ${T}.ID_TURMA)`,
				emLista: (valores) => `EXISTS (SELECT 1 FROM ${banco()}.turma_horario x WHERE x.LIG_ID_TURMA = ${T}.ID_TURMA AND UPPER(x.DIA_SEMANA) IN (${valores}))`,
			};
		},
		obs: { rotulo: 'Observações', grupo: 'Identificação', tipo: 'texto', sql: `IFNULL(${T}.OBS, '')` },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: data('DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Data de alteração', grupo: 'Datas', tipo: 'data', sql: data('DATA_ALTERACAO') },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Turma', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		nome_curso: { rotulo: 'Curso', grupo: 'Curso', tipo: 'texto', padrao: true, dado: 'nome_curso', ordem: 'nome_curso' },
		nome_pacote: { rotulo: 'Pacote', grupo: 'Curso', tipo: 'texto', dado: 'nome_pacote', ordem: 'nome_pacote' },
		nome_empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'nome_empresa', ordem: 'nome_empresa' },
		dias: { rotulo: 'Dias', grupo: 'Horários', tipo: 'texto', padrao: true, dado: 'dias' },
		professores: { rotulo: 'Professores', grupo: 'Horários', tipo: 'texto', dado: 'professores' },
		get salas() { return { rotulo: 'Salas', grupo: 'Horários', tipo: 'texto', sql: `IFNULL(${SALAS(banco())}, '')` }; },
		minutos_semana: { rotulo: 'Horas/semana', grupo: 'Horários', tipo: 'horas', dado: 'minutos_semana', ordem: 'minutos_semana' },
		data_inicio: { rotulo: 'Início', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_inicio', ordem: 'data_inicio' },
		data_termino: { rotulo: 'Término', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_termino', ordem: 'data_termino' },
		proxima_aula: { rotulo: 'Próxima aula', grupo: 'Datas', tipo: 'data', dado: 'proxima_aula', ordem: 'proxima_aula' },
		qtd_alunos: { rotulo: 'Alunos', grupo: 'Alunos', tipo: 'numero', padrao: true, dado: 'qtd_alunos', ordem: 'qtd_alunos' },
		capacidade: { rotulo: 'Capacidade', grupo: 'Alunos', tipo: 'numero', dado: 'capacidade', ordem: 'capacidade' },
		permitir_matricula: { rotulo: 'Matrículas', grupo: 'Alunos', tipo: 'sn', dado: 'permitir_matricula', ordem: 'permitir_matricula' },
		qtd_aulas: { rotulo: 'Aulas previstas', grupo: 'Aulas', tipo: 'numero', dado: 'qtd_aulas', ordem: 'qtd_aulas' },
		qtd_lancadas: { rotulo: 'Aulas lançadas', grupo: 'Aulas', tipo: 'numero', dado: 'qtd_lancadas', ordem: 'qtd_lancadas' },
		andamento: { rotulo: 'Andamento', grupo: 'Datas', tipo: 'andamento', padrao: true, dado: 'andamento', ordem: 'andamento' },
		nome_status: { rotulo: 'Status', grupo: 'Identificação', tipo: 'status', padrao: true, dado: 'nome_status', ordem: 'nome_status' },
		obs: { rotulo: 'Observações', grupo: 'Identificação', tipo: 'texto', dado: 'obs', ordem: 'obs' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	}),
	atalhos: [
		{ nome: 'Em andamento', definicao: { op: 'E', itens: [{ campo: 'andamento', operador: 'em', valor: ['EM_ANDAMENTO'] }] } },
		{ nome: 'A iniciar', definicao: { op: 'E', itens: [{ campo: 'andamento', operador: 'em', valor: ['A_INICIAR'] }] } },
		{ nome: 'Com vagas', definicao: { op: 'E', itens: [{ campo: 'vagas', operador: 'maior', valor: 0 }] } },
		{ nome: 'Sem alunos', definicao: { op: 'E', itens: [{ campo: 'qtd_alunos', operador: 'igual', valor: 0 }] } },
	],

	/** Listas da tela: empresas liberadas, cursos (com os pacotes e sub-pacotes), status de turma, salas e a integração SAXWeb. */
	async opcoes({ consultar, PED, PRI, PUB }, req) {
		const condEmpresa = await filiais.condicao(req, 'e.FILIAL');
		const [empresas, cursos, pacotes, subpacotes, status, salas, integracao, podeStatus] = await Promise.all([
			listaEmpresas(consultar, PRI, condEmpresa),
			consultar(`SELECT ID_CURSO valor, CONCAT(DESCRICAO, IF(SIGLA <> '', CONCAT(' (', SIGLA, ')'), '')) texto, IF(ATIVO = 'N', 'N', 'S') ativo
				FROM ${PED}.curso ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT cp.LIG_ID_CURSO curso, cp.LIG_ID_PACOTE valor, p.DESCRICAO texto FROM ${PED}.curso_pacote cp
				JOIN ${PED}.pacote p ON p.ID_PACOTE = cp.LIG_ID_PACOTE WHERE cp.LIG_ID_PACOTE <> 0 ORDER BY p.DESCRICAO`).catch(() => []),
			consultar(`SELECT s.LIG_ID_PACOTE pacote, s.ID_PACOTE_SUB valor, s.DESCRICAO texto FROM ${PED}.pacote_sub s WHERE s.ID_PACOTE_SUB <> 0 ORDER BY s.DESCRICAO`).catch(() => []),
			listaStatus(consultar, PUB, PED),
			consultar(`SELECT s.ID_SALA valor, s.DESCRICAO texto, s.LIG_ID_EMPRESA empresa, IF(s.SITUACAO = 'False', 'N', 'S') ativo
				FROM ${PED}.sala s WHERE 1 = 1 ${await filiais.condicao(req, 's.LIG_ID_EMPRESA')} ORDER BY s.DESCRICAO`).catch(() => []),
			consultar(`SELECT COUNT(*) qtd FROM ${PRI}.empresas WHERE INTEGRASAXWEB = 'S'`).catch(() => [{ qtd: 0 }]),
			req ? helper.verificarPermissao('182.01', req.userId).catch(() => false) : false,
		]);
		const iniciais = {};
		for (const e of empresas) iniciais[e.valor] = await statusInicial(consultar, PED, e.valor);
		return {
			empresas, cursos, pacotes, subpacotes, status, salas, status_inicial: iniciais, pode_alterar_status: !!podeStatus,
			dias: prePauta.DIAS.map((d) => ({ valor: d, texto: ROTULO_DIA[d] })),
			integracao_saxweb: Number(integracao[0] && integracao[0].qtd) > 0,
		};
	},
	async opcoesFiltro({ consultar, PED, PRI, PUB }, req) {
		const [empresas, cursos, pacotes, status, salas, professores] = await Promise.all([
			listaEmpresas(consultar, PRI, await filiais.condicao(req, 'e.FILIAL')),
			consultar(`SELECT ID_CURSO valor, DESCRICAO texto FROM ${PED}.curso ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT ID_PACOTE valor, DESCRICAO texto FROM ${PED}.pacote WHERE ID_PACOTE <> 0 ORDER BY DESCRICAO`).catch(() => []),
			listaStatus(consultar, PUB, PED),
			consultar(`SELECT s.ID_SALA valor, s.DESCRICAO texto FROM ${PED}.sala s WHERE 1 = 1 ${await filiais.condicao(req, 's.LIG_ID_EMPRESA')} ORDER BY s.DESCRICAO`).catch(() => []),
			consultar(`SELECT DISTINCT v.CODIGO valor, v.NOME texto FROM ${PED}.turma_horario h JOIN ${PUB}.cad_vend v ON v.CODIGO = h.LIG_ID_PROFESSOR ORDER BY v.NOME`).catch(() => []),
		]);
		const lista = (l) => l.map((x) => ({ valor: String(x.valor), texto: x.texto }));
		return {
			empresa: lista(empresas), curso: lista(cursos), pacote: lista(pacotes), status: lista(status), sala: lista(salas), professor: lista(professores),
			andamento: Object.entries(ANDAMENTOS).map(([valor, texto]) => ({ valor, texto })),
			dia_semana: prePauta.DIAS.map((d) => ({ valor: d, texto: ROTULO_DIA[d] })),
		};
	},

	/** Horários da turma (com sala, professor e sub-pacote) para o formulário, a prévia e o log. */
	async detalhar(r, { consultar, PED, PUB }) {
		const horarios = await consultar(`SELECT h.ID_CONTROLE codigo, UPPER(h.DIA_SEMANA) dia, TIME_FORMAT(h.HORA_INICIAL, '%H:%i') inicio, TIME_FORMAT(h.HORA_FINAL, '%H:%i') fim,
			h.LIG_ID_SALA sala, IFNULL(s.DESCRICAO, '') nome_sala, h.LIG_ID_PROFESSOR professor, IFNULL(v.NOME, '') nome_professor,
			h.LIG_ID_SUBPACOTE subpacote, IF(h.LIG_ID_SUBPACOTE = 0, '', IFNULL(ps.DESCRICAO, '')) nome_subpacote
			FROM ${PED}.turma_horario h
			LEFT JOIN ${PED}.sala s ON s.ID_SALA = h.LIG_ID_SALA
			LEFT JOIN ${PUB}.cad_vend v ON v.CODIGO = h.LIG_ID_PROFESSOR
			LEFT JOIN ${PED}.pacote_sub ps ON ps.ID_PACOTE_SUB = h.LIG_ID_SUBPACOTE
			WHERE h.LIG_ID_TURMA = :codigo
			ORDER BY FIELD(UPPER(h.DIA_SEMANA), ${prePauta.DIAS.map((d) => `'${d}'`).join(', ')}), h.HORA_INICIAL`, { codigo: r.codigo });
		r.horarios = horarios;
		['empresa', 'curso', 'pacote', 'status', 'capacidade', 'qtd_alunos', 'qtd_aulas', 'qtd_lancadas', 'minutos_semana'].forEach((c) => { r[c] = r[c] === null ? null : Number(r[c]) || 0; });
	},

	/** Prévia: horários, alunos ativos, próximas aulas e o andamento das aulas (lançadas / previstas). */
	async resumo(r, { consultar, PED, PRI, PUB }) {
		const [alunos, proximas] = await Promise.all([
			consultar(`SELECT ct.LIG_ID_CONTRATO contrato, o.CLIENTE cliente, IFNULL(c.NOME, '') nome, IFNULL(TRIM(st.DESCRICAO), '') status, IFNULL(st.COR, 0) cor_status,
				DATE_FORMAT(NULLIF(ct.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d') data_entrada
				FROM ${PED}.contrato_turma ct
				LEFT JOIN ${PRI}.cad_orca o ON o.CODIGO = ct.LIG_ID_CONTRATO
				LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = o.CLIENTE
				LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = o.STATUS
				WHERE ct.LIG_ID_TURMA_ORIGEM = :codigo AND ct.SITUACAO = 'True' ORDER BY c.NOME LIMIT 60`, { codigo: r.codigo }).catch(() => []),
			consultar(`SELECT DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data, TIME_FORMAT(p.AULA_HORA, '%H:%i') hora, TIME_FORMAT(p.AULA_TEMPO, '%H:%i') tempo,
				IFNULL(d.DESCRICAO, '') disciplina, IFNULL(v.NOME, '') professor
				FROM ${PED}.pauta p LEFT JOIN ${PED}.disciplina d ON d.ID_DISCIPLINA = p.LIG_ID_DISCIPLINA
				LEFT JOIN ${PUB}.cad_vend v ON v.CODIGO = p.LIG_ID_PROFESSOR
				WHERE p.LIG_ID_TURMA = :codigo AND p.SITUACAO_PAUTA <> 'True' AND p.AULA_DATA >= CURDATE()
				ORDER BY p.AULA_DATA, p.AULA_HORA LIMIT 5`, { codigo: r.codigo }).catch(() => []),
		]);
		return { ...r, alunos, proximas };
	},

	async montar(body, { v, consultar, PED, PRI, PUB, req, atual, codigoAtual }) {
		const dados = {
			DESCRICAO: v.texto('descricao', 'o nome da turma', { max: 100, obrigatorio: true }),
			LIG_ID_CURSO: v.inteiro('curso', 'o curso', { min: 1, obrigatorio: true }),
			LIG_ID_PACOTE: v.inteiro('pacote', 'o pacote', { min: 0 }),
			CAPACIDADE_ALUNO: v.inteiro('capacidade', 'a capacidade de alunos', { min: 0, max: 99999 }),
			PERMITIR_MATRICULA: v.sn('permitir_matricula', 'S') === 'N' ? 'False' : 'True',
			OBS: v.bruto('obs').slice(0, 5000),
		};
		if (v.bruto('obs').length > 5000) v.problema('As observações devem ter até 5.000 caracteres');
		const inicio = v.bruto('data_inicio').slice(0, 10);
		if (!inicio) v.problema('Informe a data de início');
		else if (!dataValida(inicio)) v.problema('A data de início é inválida');
		dados.DATA_INICIO = dataValida(inicio) ? inicio : null;

		// Empresa (liberada ao usuário)
		const empresa = v.inteiro('empresa', 'a empresa', { min: 1, obrigatorio: true });
		if (empresa) {
			const [e] = await consultar(`SELECT FILIAL FROM ${PRI}.empresas WHERE FILIAL = :filial`, { filial: empresa });
			if (!e) v.problema(`A empresa ${empresa} não existe`);
			else if (!(await filiais.liberada(req, empresa))) v.problema(`A empresa ${empresa} não está liberada para você (Colaboradores > Liberação de filial)`);
		}
		if (comColuna.get(PED)) dados.LIG_ID_EMPRESA = empresa || null;

		// Curso e pacote
		if (dados.LIG_ID_CURSO) {
			const [curso] = await consultar(`SELECT ID_CURSO, ATIVO FROM ${PED}.curso WHERE ID_CURSO = :c`, { c: dados.LIG_ID_CURSO });
			if (!curso) v.problema(`O curso ${dados.LIG_ID_CURSO} não existe`);
			else {
				const pacotes = await consultar(`SELECT LIG_ID_PACOTE p FROM ${PED}.curso_pacote WHERE LIG_ID_CURSO = :c AND LIG_ID_PACOTE <> 0`, { c: dados.LIG_ID_CURSO });
				if (pacotes.length && !dados.LIG_ID_PACOTE) v.problema('Escolha o pacote do curso');
				else if (dados.LIG_ID_PACOTE && !pacotes.some((x) => Number(x.p) === dados.LIG_ID_PACOTE)) v.problema('O pacote escolhido não é deste curso');
			}
		}

		// Status: inicial do parâmetro da empresa; outro (ou trocar depois) exige 182.01
		const inicial = await statusInicial(consultar, PED, empresa);
		const pedido = v.bruto('status') === '' ? null : v.inteiro('status', 'o status', { min: 1 });
		const atualStatus = atual ? Number(atual.status) || 0 : null;
		let status = atual ? (pedido === null ? atualStatus : pedido) : (pedido === null ? inicial : pedido);
		const mudou = atual ? status !== atualStatus : (status !== inicial);
		if (mudou && status) {
			const pode = await helper.verificarPermissao('182.01', req && req.userId).catch(() => false);
			if (!pode) {
				v.problema(atual
					? 'Você não tem permissão para trocar o status da turma (Permissões de Acesso > Aba Pedagógico > Status > 182 - Alterar Status da Turma > Marcar Permitir (182.01))'
					: 'Você não tem permissão para escolher um status diferente do inicial da empresa (Permissões de Acesso > Aba Pedagógico > Status > 182 - Alterar Status da Turma > Marcar Permitir (182.01))');
				status = atual ? atualStatus : inicial;
			}
		}
		if (!status) v.problema('Escolha o status da turma (ou defina o status inicial em Empresas > Parâmetros da empresa > Pedagógico)');
		else {
			const [s] = await consultar(`SELECT CODIGO FROM ${PUB}.cad_status WHERE CODIGO = :s`, { s: status });
			if (!s) v.problema(`O status ${status} não existe`);
		}
		dados.LIG_ID_STATUS = status || 0;

		if (body.id_saxweb !== undefined) {
			const id = v.bruto('id_saxweb');
			if (id !== '' && !/^\d{1,9}$/.test(id)) v.problema('O código no SAXWeb deve ser um número inteiro');
			dados.id_saxweb = id === '' ? null : Number(id);
		}

		// ---- horários ----
		const pedidos = v.lista('horarios');
		const horarios = [];
		if (!pedidos.length) v.problema('Inclua ao menos um horário (dia da semana, início, fim, sala e professor)');
		const salas = new Map();
		const existentes = new Set(((atual && atual.horarios) || []).map((h) => Number(h.codigo)));
		const usados = new Set();
		const subpacotesDoPacote = dados.LIG_ID_PACOTE
			? new Set((await consultar(`SELECT ID_PACOTE_SUB s FROM ${PED}.pacote_sub WHERE LIG_ID_PACOTE = :p`, { p: dados.LIG_ID_PACOTE })).map((x) => Number(x.s)))
			: new Set();
		for (const [i, h] of pedidos.entries()) {
			const linha = `Horário ${i + 1}`;
			const dia = String((h && h.dia) || '').toUpperCase();
			const ini = String((h && h.inicio) || '').trim().slice(0, 5);
			const fim = String((h && h.fim) || '').trim().slice(0, 5);
			const sala = parseInt(h && h.sala, 10) || 0;
			const professor = parseInt(h && h.professor, 10) || 0;
			const subpacote = parseInt(h && h.subpacote, 10) || 0;
			if (!prePauta.DIAS.includes(dia)) v.problema(`${linha}: escolha o dia da semana`);
			if (!horaValida(ini) || !horaValida(fim)) v.problema(`${linha}: informe o início e o fim (horas:minutos)`);
			else if (prePauta.minutos(fim) <= prePauta.minutos(ini)) v.problema(`${linha}: o fim deve ser depois do início`);
			if (!sala) v.problema(`${linha}: escolha a sala`);
			else {
				if (!salas.has(sala)) salas.set(sala, (await consultar(`SELECT ID_SALA, LIG_ID_EMPRESA empresa, DESCRICAO nome FROM ${PED}.sala WHERE ID_SALA = :s`, { s: sala }))[0] || null);
				const s = salas.get(sala);
				if (!s) v.problema(`${linha}: a sala ${sala} não existe`);
				else if (empresa && Number(s.empresa) !== empresa) v.problema(`${linha}: a sala ${s.nome} é de outra empresa (as salas da turma são da empresa da turma)`);
			}
			if (!professor) v.problema(`${linha}: escolha o professor`);
			else {
				const [p] = await consultar(`SELECT CODIGO FROM ${PUB}.cad_vend WHERE CODIGO = :p`, { p: professor });
				if (!p) v.problema(`${linha}: o professor ${professor} não existe`);
			}
			if (subpacote && !subpacotesDoPacote.has(subpacote)) v.problema(`${linha}: o sub-pacote escolhido não é do pacote da turma`);
			// Mesmo dia com horários que se sobrepõem na própria turma
			const sobreposto = horarios.find((o) => o.dia === dia && prePauta.minutos(o.inicio) < prePauta.minutos(fim) && prePauta.minutos(o.fim) > prePauta.minutos(ini));
			if (sobreposto && horaValida(ini) && horaValida(fim)) v.problema(`${linha}: sobrepõe outro horário da turma no mesmo dia (${ROTULO_DIA[dia]} ${sobreposto.inicio}–${sobreposto.fim})`);
			// Na alteração, o código liga a linha ao horário gravado (alterado no lugar)
			let codigoHorario = atual ? parseInt(h && h.codigo, 10) || 0 : 0;
			if (codigoHorario && (!existentes.has(codigoHorario) || usados.has(codigoHorario))) codigoHorario = 0;
			if (codigoHorario) usados.add(codigoHorario);
			horarios.push({ codigo: codigoHorario, dia, inicio: ini, fim, sala, professor, subpacote });
		}

		// Aulas que o recálculo mantém: os gatilhos do desktop as apagariam ao remover horário ou trocar curso/início
		if (atual) {
			const [{ qtd }] = await consultar(`SELECT COUNT(*) qtd FROM ${PED}.pauta p WHERE p.LIG_ID_TURMA = :codigo AND ${prePauta.MANTIDA('p', PED)}`, { codigo: codigoAtual });
			if (Number(qtd) > 0) {
				const removidos = [...existentes].filter((c) => !usados.has(c)).length;
				const explicacao = `a turma tem ${qtd} aula(s) lançada(s), com chamada ou manual(is) e o banco do MaestriaTech apaga todas as aulas da turma (inclusive essas) nessa operação`;
				if (removidos) v.problema(`Não dá para remover horário: ${explicacao}. Altere o dia, a hora, a sala ou o professor do horário em vez de removê-lo`);
				if (dados.LIG_ID_CURSO && dados.LIG_ID_CURSO !== Number(atual.curso)) v.problema(`Não dá para trocar o curso: ${explicacao}`);
				if (dados.DATA_INICIO && dados.DATA_INICIO !== (atual.data_inicio ? String(atual.data_inicio).slice(0, 10) : null)) v.problema(`Não dá para trocar a data de início: ${explicacao}`);
			}
		}

		const avisos = await conflitos({ consultar, PED, PUB }, horarios, codigoAtual);
		// Gera de novo a pré-pauta na inclusão e quando muda o que ela usa
		const regerar = !atual || [...existentes].some((c) => !usados.has(c)) || dados.DATA_INICIO !== (atual.data_inicio ? String(atual.data_inicio).slice(0, 10) : null)
			|| dados.LIG_ID_CURSO !== Number(atual.curso) || dados.LIG_ID_PACOTE !== Number(atual.pacote)
			|| assinaturaHorarios(horarios) !== assinaturaHorarios(atual.horarios);
		return { dados, listas: { horarios, avisos, regerar } };
	},
	unico: [{ colunas: ['DESCRICAO'], mensagem: 'Já existe uma turma com este nome' }],

	/**
	 * Horários gravados no lugar: altera os que vieram com código, inclui os novos e remove os que saíram (a remoção dispara
	 * o gatilho do desktop que apaga as pautas da turma; só chega aqui sem aula mantida, e a pré-pauta é gerada de novo).
	 */
	async gravarListas(codigo, { horarios }, { executar, PED }, { novo, atual } = {}) {
		const manter = new Set(horarios.filter((h) => h.codigo).map((h) => h.codigo));
		const sair = novo ? [] : ((atual && atual.horarios) || []).map((h) => Number(h.codigo)).filter((id) => !manter.has(id));
		if (sair.length) await executar(`DELETE FROM ${PED}.turma_horario WHERE LIG_ID_TURMA = :codigo AND ID_CONTROLE IN (:sair)`, { codigo, sair });
		for (const h of horarios) {
			const valores = { codigo, id: h.codigo, subpacote: h.subpacote, sala: h.sala, professor: h.professor, dia: h.dia, inicio: `${h.inicio}:00`, fim: `${h.fim}:00` };
			if (h.codigo) {
				await executar(`UPDATE ${PED}.turma_horario SET LIG_ID_SUBPACOTE = :subpacote, LIG_ID_SALA = :sala, LIG_ID_PROFESSOR = :professor, DIA_SEMANA = :dia,
					HORA_INICIAL = :inicio, HORA_FINAL = :fim WHERE ID_CONTROLE = :id AND LIG_ID_TURMA = :codigo`, valores);
			} else {
				await executar(`INSERT INTO ${PED}.turma_horario (LIG_ID_TURMA, LIG_ID_SUBPACOTE, LIG_ID_SALA, LIG_ID_PROFESSOR, DIA_SEMANA, HORA_INICIAL, HORA_FINAL, DATA_CADASTRO)
					VALUES (:codigo, :subpacote, :sala, :professor, :dia, :inicio, :fim, CURDATE())`, valores);
			}
		}
	},
	/** Na mesma transação: gera a pré-pauta quando preciso e devolve o resultado e os avisos de conflito. */
	async depoisDeGravar(codigo, { PED }, { listas, transaction }) {
		const resposta = { avisos: listas.avisos || [] };
		if (listas.regerar) {
			resposta.pre_pauta = await prePauta.gerar({ banco: require('../../../databases/sq_principal'), transaction, PED, turma: codigo, empresaSql: EMPRESA(PED) });
			resposta.avisos.push(...resposta.pre_pauta.avisos);
		}
		return resposta;
	},
	/** Exclusão sem uso: as pré-pautas automáticas e os feriados da própria turma saem junto (horários em cascata). */
	async excluirFilhos(lista, { executar, PED }) {
		await executar(`DELETE p FROM ${PED}.pauta p WHERE p.LIG_ID_TURMA IN (:lista) AND NOT ${prePauta.MANTIDA('p', PED)}`, { lista });
		await executar(`DELETE FROM ${PED}.feriado WHERE TURMA_ID IN (:lista)`, { lista });
	},

	usos,
	rotulos: {
		descricao: 'Nome da turma', empresa: 'Empresa', curso: 'Curso', pacote: 'Pacote', status: 'Status', capacidade: 'Capacidade de alunos',
		permitir_matricula: 'Permitir matrículas', data_inicio: 'Data de início', data_termino: 'Data de término', obs: 'Observações',
		id_saxweb: 'Código no SAXWeb', horarios: 'Horários',
	},
	paraLog: (r) => ({
		descricao: r.descricao, empresa: r.empresa ? `${r.empresa} - ${r.nome_empresa}` : '', curso: r.nome_curso || '', pacote: r.nome_pacote || '',
		status: r.nome_status || '', capacidade: String(r.capacidade || 0), permitir_matricula: r.permitir_matricula === 'N' ? 'Não' : 'Sim',
		data_inicio: dataBr(r.data_inicio), data_termino: dataBr(r.data_termino), obs: r.obs || '', id_saxweb: r.id_saxweb ? String(r.id_saxweb) : '',
		horarios: (r.horarios || []).map((h) => `${ROTULO_DIA[h.dia] || h.dia} ${h.inicio}–${h.fim}, ${h.nome_sala}, ${h.nome_professor}${h.nome_subpacote ? `, ${h.nome_subpacote}` : ''}`).join('; '),
	}),
	descricao: (r) => `${r.descricao}${r.nome_curso ? ` - ${r.nome_curso}` : ''}`,
	hhmm,
};
