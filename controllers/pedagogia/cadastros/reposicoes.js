/*
 * Pedagogia > Agendamentos > Reposições: listagem das reposições de aula (tabela pauta_aula_reposicao do banco da
 * Pedagogia). Desktop: PEDAGOGICO/forms_consulta/u_consultareposicao.pas e data_module/u_dm_pauta_reposicao.pas, com
 * as decisões de 21/12/2026 (a lista do desktop só mostrava as de hoje em diante; aqui: próximas, realizadas ou todas).
 * Só a listagem, o filtro avançado, as colunas, as opções e a prévia passam pelo motor (somenteLeitura): agendar,
 * alterar, excluir e a presença ficam em controllers/pedagogia/reposicao_acoes.js (com as regras de pauta_acoes.js).
 * A reposição pertence à empresa da turma da aula perdida: só as das empresas liberadas ao usuário (Liberação de filial).
 */

const filiais = require('../../../utils/filiais_usuario');
const turmas = require('./turmas');
const chamada = require('../../../services/pedagogia/chamada');

const R = 'r';
const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');
const NOME_EMPRESA = (e) => `COALESCE(NULLIF(TRIM(${e}.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(${e}.NOME_FANTASIA), ''), ${e}.RAZAO_SOCIAL)`;
const EMPRESA = () => turmas.EMPRESA(banco(), 't');

const TIPO = `IF(${R}.TIPO_REPOSICAO = 1, 'OUTRA_TURMA', 'DIA_ESPECIAL')`;
const TIPOS = { OUTRA_TURMA: 'Em outra turma', DIA_ESPECIAL: 'Em um dia especial' };
const PRESENCA = `IF(${R}.PRESENCA = 'True', 'COMPARECEU', IF(${R}.PRESENCA = 'False', 'FALTOU', 'AGUARDANDO'))`;
const PRESENCAS = { AGUARDANDO: 'Aguardando', COMPARECEU: 'Compareceu', FALTOU: 'Faltou' };
// Período da reposição em relação a hoje (o desktop só listava as de hoje em diante)
const MOMENTOS = { PROXIMAS: 'Próximas', REALIZADAS: 'Realizadas' };
const MOMENTO = { PROXIMAS: `${R}.DATA_REPOSICAO >= CURDATE()`, REALIZADAS: `${R}.DATA_REPOSICAO < CURDATE()` };
const SEM_PRESENCA = `IF(${R}.DATA_REPOSICAO < CURDATE() AND ${R}.PRESENCA IS NULL, 'S', 'N')`;
const DIAS_SEMANA = ['DOMINGO', 'SEGUNDA-FEIRA', 'TERCA-FEIRA', 'QUARTA-FEIRA', 'QUINTA-FEIRA', 'SEXTA-FEIRA', 'SABADO'];
const QUANDO = `TIMESTAMP(${R}.DATA_REPOSICAO, ${R}.HORA_INICIO)`;

const listaEmpresas = (consultar, PRI, cond) => consultar(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', ${NOME_EMPRESA('e')}) texto
	FROM ${PRI}.empresas e WHERE 1 = 1 ${cond} ORDER BY e.FILIAL`);

module.exports = {
	chave: 'reposicoes',
	tela: 'pedagogia_reposicoes',
	item: '1059',
	tabela: 'pauta_aula_reposicao',
	pk: 'ID_REPOSICAO',
	alias: R,
	nome: { singular: 'reposição', plural: 'reposições', artigo: 'a' },
	somenteLeitura: true,
	TIPOS,
	PRESENCAS,
	EMPRESA,

	preparar: (c) => turmas.preparar(c),

	joins: ({ PED, PRI, PUB }) => `JOIN ${PED}.pauta_aula pa ON pa.ID_CONTROLE = ${R}.LIG_ID_PAUTA_AULA
		JOIN ${PED}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA
		JOIN ${PED}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA
		LEFT JOIN ${PED}.curso tc ON tc.ID_CURSO = t.LIG_ID_CURSO
		LEFT JOIN ${PED}.disciplina d ON d.ID_DISCIPLINA = p.LIG_ID_DISCIPLINA
		LEFT JOIN ${PED}.turma tr ON tr.ID_TURMA = ${R}.LIG_ID_TURMA
		LEFT JOIN ${PED}.sala s ON s.ID_SALA = ${R}.LIG_ID_SALA
		LEFT JOIN ${PUB}.cad_vend v ON v.CODIGO = ${R}.LIG_ID_PROFESSOR
		LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
		LEFT JOIN ${PRI}.empresas te ON te.FILIAL = ${EMPRESA()}`,
	restricao: (req) => filiais.condicao(req, EMPRESA()),

	select: () => `${R}.ID_REPOSICAO codigo, ${TIPO} tipo, DATE_FORMAT(${R}.DATA_REPOSICAO, '%Y-%m-%d') data,
		TIME_FORMAT(${R}.HORA_INICIO, '%H:%i') hora_inicio, TIME_FORMAT(${R}.HORA_FIM, '%H:%i') hora_fim,
		${R}.LIG_ID_TURMA turma_reposicao, IFNULL(tr.DESCRICAO, '') nome_turma_reposicao,
		${R}.LIG_ID_PROFESSOR professor, IFNULL(v.NOME, '') nome_professor, ${R}.LIG_ID_SALA sala, IFNULL(s.DESCRICAO, '') nome_sala,
		${PRESENCA} presenca, ${SEM_PRESENCA} sem_presenca,
		p.ID_PAUTA pauta, pa.ID_CONTROLE controle, pa.LIG_ID_CONTRATO contrato, pa.LIG_ID_ALUNO aluno, IFNULL(c.NOME, '') nome_aluno,
		DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data_aula, TIME_FORMAT(p.AULA_HORA, '%H:%i') hora_aula,
		p.LIG_ID_TURMA turma, t.DESCRICAO nome_turma, t.LIG_ID_CURSO curso, IFNULL(tc.DESCRICAO, '') nome_curso,
		p.LIG_ID_DISCIPLINA disciplina, IFNULL(d.DESCRICAO, '') nome_disciplina,
		${EMPRESA()} empresa, IFNULL(${NOME_EMPRESA('te')}, '') nome_empresa,
		DATE_FORMAT(NULLIF(${R}.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d') data_cadastro, DATE_FORMAT(${R}.DATA_ALTERACAO, '%Y-%m-%d') data_alteracao`,
	busca: { textos: ['c.NOME', 't.DESCRICAO', 'tr.DESCRICAO', 'd.DESCRICAO', 'v.NOME', 's.DESCRICAO', 'tc.DESCRICAO'], codigos: [`${R}.ID_REPOSICAO`, 'pa.LIG_ID_CONTRATO'] },
	filtros: {
		momento: (v) => (MOMENTO[v] ? [MOMENTO[v], {}] : null),
		presenca: (v) => (PRESENCAS[v] ? [`${PRESENCA} = :filtro_presenca`, { filtro_presenca: v }] : null),
		tipo: (v) => (TIPOS[v] ? [`${TIPO} = :filtro_tipo`, { filtro_tipo: v }] : null),
		empresa: (v) => (/^\d+$/.test(v) ? [`${EMPRESA()} = :filtro_empresa`, { filtro_empresa: Number(v) }] : null),
		curso: (v) => (/^\d+$/.test(v) ? ['t.LIG_ID_CURSO = :filtro_curso', { filtro_curso: Number(v) }] : null),
		turma: (v) => (/^\d+$/.test(v) ? ['p.LIG_ID_TURMA = :filtro_turma', { filtro_turma: Number(v) }] : null),
		turma_reposicao: (v) => (/^\d+$/.test(v) ? [`${R}.LIG_ID_TURMA = :filtro_turma_reposicao`, { filtro_turma_reposicao: Number(v) }] : null),
		professor: (v) => (/^\d+$/.test(v) ? [`${R}.LIG_ID_PROFESSOR = :filtro_professor`, { filtro_professor: Number(v) }] : null),
		data_de: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? [`${R}.DATA_REPOSICAO >= :filtro_data_de`, { filtro_data_de: v }] : null),
		data_ate: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? [`${R}.DATA_REPOSICAO <= :filtro_data_ate`, { filtro_data_ate: v }] : null),
		contrato: (v) => (/^\d+$/.test(v) ? ['pa.LIG_ID_CONTRATO = :filtro_contrato', { filtro_contrato: Number(v) }] : null),
		aluno: (v) => (/^\d+$/.test(v) ? ['pa.LIG_ID_ALUNO = :filtro_aluno', { filtro_aluno: Number(v) }] : null),
		pauta: (v) => (/^\d+$/.test(v) ? ['p.ID_PAUTA = :filtro_pauta', { filtro_pauta: Number(v) }] : null),
	},
	ordenacoes: {
		codigo: `${R}.ID_REPOSICAO`, data: QUANDO, nome_aluno: 'c.NOME', contrato: 'pa.LIG_ID_CONTRATO', data_aula: 'p.AULA_DATA',
		nome_turma: 't.DESCRICAO', nome_disciplina: 'nome_disciplina', nome_turma_reposicao: 'nome_turma_reposicao', tipo: 'tipo',
		nome_professor: 'nome_professor', nome_sala: 'nome_sala', presenca: 'presenca', nome_empresa: 'nome_empresa', nome_curso: 'nome_curso',
		data_cadastro: `${R}.DATA_CADASTRO`,
	},
	// Próximas primeiro: as de hoje e as seguintes em ordem de data e hora
	ordemPadrao: 'data',

	campos: () => ({
		codigo: { rotulo: 'Número da reposição', grupo: 'Reposição', tipo: 'numero', sql: `${R}.ID_REPOSICAO` },
		tipo: { rotulo: 'Onde repor', grupo: 'Reposição', tipo: 'lista', valorTexto: true, sql: TIPO },
		data: { rotulo: 'Data da reposição', grupo: 'Reposição', tipo: 'data', sql: `DATE_FORMAT(${R}.DATA_REPOSICAO, '%Y-%m-%d')` },
		ja_passou: { rotulo: 'Reposição até ontem', grupo: 'Reposição', tipo: 'sn', sql: `IF(${R}.DATA_REPOSICAO < CURDATE(), 'S', 'N')` },
		dia_semana: { rotulo: 'Dia da semana da reposição', grupo: 'Reposição', tipo: 'lista', valorTexto: true, sql: `UPPER(ELT(DAYOFWEEK(${R}.DATA_REPOSICAO), ${DIAS_SEMANA.map((d) => `'${d}'`).join(', ')}))` },
		turma_reposicao: { rotulo: 'Turma da reposição', grupo: 'Reposição', tipo: 'lista', sql: `${R}.LIG_ID_TURMA` },
		professor: { rotulo: 'Professor da reposição', grupo: 'Reposição', tipo: 'lista', sql: `${R}.LIG_ID_PROFESSOR` },
		sala: { rotulo: 'Sala da reposição', grupo: 'Reposição', tipo: 'lista', sql: `${R}.LIG_ID_SALA` },
		presenca: { rotulo: 'Presença na reposição', grupo: 'Reposição', tipo: 'lista', valorTexto: true, sql: PRESENCA },
		sem_presenca: { rotulo: 'Já passou e sem presença registrada', grupo: 'Reposição', tipo: 'sn', sql: SEM_PRESENCA },
		justificativa: { rotulo: 'Observação da reposição', grupo: 'Reposição', tipo: 'texto', sql: `IFNULL(${R}.JUSTIFICATIVA, '')` },
		data_cadastro: { rotulo: 'Agendada em', grupo: 'Reposição', tipo: 'data', sql: `DATE_FORMAT(NULLIF(${R}.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d')` },
		contrato: { rotulo: 'Contrato', grupo: 'Aluno', tipo: 'numero', sql: 'pa.LIG_ID_CONTRATO' },
		nome_aluno: { rotulo: 'Nome do aluno', grupo: 'Aluno', tipo: 'texto', sql: "IFNULL(c.NOME, '')" },
		data_aula: { rotulo: 'Data da aula perdida', grupo: 'Aula perdida', tipo: 'data', sql: "DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d')" },
		get empresa() { return { rotulo: 'Empresa', grupo: 'Aula perdida', tipo: 'lista', sql: EMPRESA() }; },
		curso: { rotulo: 'Curso', grupo: 'Aula perdida', tipo: 'lista', sql: 't.LIG_ID_CURSO' },
		turma: { rotulo: 'Turma da aula perdida', grupo: 'Aula perdida', tipo: 'lista', sql: 'p.LIG_ID_TURMA' },
		disciplina: { rotulo: 'Disciplina', grupo: 'Aula perdida', tipo: 'lista', sql: 'p.LIG_ID_DISCIPLINA' },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Nº', grupo: 'Reposição', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		data: { rotulo: 'Reposição', grupo: 'Reposição', tipo: 'reposicao_quando', fixa: true, padrao: true, dado: 'data', ordem: 'data' },
		nome_aluno: { rotulo: 'Aluno', grupo: 'Aluno', tipo: 'titulo', fixa: true, padrao: true, dado: 'nome_aluno', ordem: 'nome_aluno' },
		data_aula: { rotulo: 'Aula perdida', grupo: 'Aula perdida', tipo: 'aula_perdida', padrao: true, dado: 'data_aula', ordem: 'data_aula' },
		tipo: { rotulo: 'Onde', grupo: 'Reposição', tipo: 'reposicao_onde', padrao: true, dado: 'tipo', ordem: 'nome_turma_reposicao' },
		nome_professor: { rotulo: 'Professor', grupo: 'Reposição', tipo: 'texto', padrao: true, dado: 'nome_professor', ordem: 'nome_professor' },
		nome_sala: { rotulo: 'Sala', grupo: 'Reposição', tipo: 'texto', padrao: true, dado: 'nome_sala', ordem: 'nome_sala' },
		presenca: { rotulo: 'Presença', grupo: 'Reposição', tipo: 'presenca_reposicao', padrao: true, dado: 'presenca', ordem: 'presenca' },
		nome_curso: { rotulo: 'Curso', grupo: 'Aula perdida', tipo: 'texto', dado: 'nome_curso', ordem: 'nome_curso' },
		nome_disciplina: { rotulo: 'Disciplina', grupo: 'Aula perdida', tipo: 'texto', dado: 'nome_disciplina', ordem: 'nome_disciplina' },
		nome_empresa: { rotulo: 'Empresa', grupo: 'Aula perdida', tipo: 'texto', dado: 'nome_empresa', ordem: 'nome_empresa' },
		data_cadastro: { rotulo: 'Agendada em', grupo: 'Reposição', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	}),
	atalhos: [
		{ nome: 'Já passaram e estão sem presença', definicao: { op: 'E', itens: [{ campo: 'sem_presenca', operador: 'sim' }] } },
		{ nome: 'Faltou à reposição', definicao: { op: 'E', itens: [{ campo: 'presenca', operador: 'em', valor: ['FALTOU'] }] } },
		{ nome: 'Em dia especial', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['DIA_ESPECIAL'] }] } },
	],

	/** Listas da tela: empresas liberadas, cursos, turmas (das empresas liberadas), professores e salas com reposição. */
	async opcoes({ consultar, PED, PRI, PUB }, req) {
		await turmas.preparar({ consultar, PED });
		const empresaTurma = turmas.EMPRESA(PED, 't');
		const [empresas, cursos, listaTurmas, professores, salas, disciplinas] = await Promise.all([
			listaEmpresas(consultar, PRI, await filiais.condicao(req, 'e.FILIAL')),
			consultar(`SELECT ID_CURSO valor, DESCRICAO texto FROM ${PED}.curso ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT t.ID_TURMA valor, t.DESCRICAO texto, t.LIG_ID_CURSO curso, ${empresaTurma} empresa FROM ${PED}.turma t
				WHERE 1 = 1 ${await filiais.condicao(req, empresaTurma)} ORDER BY t.DESCRICAO`).catch(() => []),
			consultar(`SELECT DISTINCT v.CODIGO valor, v.NOME texto FROM ${PED}.pauta_aula_reposicao r JOIN ${PUB}.cad_vend v ON v.CODIGO = r.LIG_ID_PROFESSOR ORDER BY v.NOME`).catch(() => []),
			consultar(`SELECT DISTINCT s.ID_SALA valor, s.DESCRICAO texto FROM ${PED}.pauta_aula_reposicao r JOIN ${PED}.sala s ON s.ID_SALA = r.LIG_ID_SALA ORDER BY s.DESCRICAO`).catch(() => []),
			consultar(`SELECT d.ID_DISCIPLINA valor, d.DESCRICAO texto FROM ${PED}.disciplina d ORDER BY d.DESCRICAO`).catch(() => []),
		]);
		const lista = (o) => Object.entries(o).map(([valor, texto]) => ({ valor, texto }));
		return { empresas, cursos, turmas: listaTurmas, professores, salas, disciplinas, tipos: lista(TIPOS), presencas: lista(PRESENCAS), momentos: lista(MOMENTOS) };
	},
	async opcoesFiltro(c, req) {
		const o = await module.exports.opcoes(c, req);
		const lista = (l) => l.map((x) => ({ valor: String(x.valor), texto: x.texto }));
		return {
			empresa: lista(o.empresas), curso: lista(o.cursos), turma: lista(o.turmas), turma_reposicao: lista(o.turmas), professor: lista(o.professores),
			sala: lista(o.salas), disciplina: lista(o.disciplinas), tipo: o.tipos, presenca: o.presencas,
			dia_semana: DIAS_SEMANA.map((d) => ({ valor: d, texto: turmas.ROTULO_DIA[d] })),
		};
	},

	detalhar(r) {
		['turma_reposicao', 'professor', 'sala', 'pauta', 'controle', 'contrato', 'aluno', 'turma', 'curso', 'disciplina', 'empresa'].forEach((k) => { r[k] = r[k] === null ? null : Number(r[k]) || 0; });
	},

	/** Prévia: o aluno (contatos e status do contrato), a aula perdida com os conteúdos e a reposição com a observação. */
	async resumo(r, { consultar, PED, PRI, PUB }) {
		const [[extra], conteudos] = await Promise.all([
			consultar(`SELECT IFNULL(${R}.JUSTIFICATIVA, '') justificativa, COALESCE(NULLIF(TRIM(c.TELEFONE_RES), ''), NULLIF(TRIM(c.TELEFONE_COM), ''), '') telefone, IFNULL(c.CELULAR, '') celular, IFNULL(c.EMAIL, '') email,
				IFNULL(TRIM(st.DESCRICAO), '') status_contrato, IFNULL(st.COR, 0) cor_status, IFNULL(pa.FALTAS_CONSECUTIVAS, 0) faltas_consecutivas
				FROM ${PED}.pauta_aula_reposicao ${R}
				JOIN ${PED}.pauta_aula pa ON pa.ID_CONTROLE = ${R}.LIG_ID_PAUTA_AULA
				LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
				LEFT JOIN ${PRI}.cad_orca o ON o.CODIGO = pa.LIG_ID_CONTRATO
				LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = o.STATUS
				WHERE ${R}.ID_REPOSICAO = :codigo`, { codigo: r.codigo }).catch(() => [{}]),
			consultar(`SELECT ac.DESCRICAO descricao, a.DESCRICAO aula FROM ${PED}.pauta_conteudo pc
				JOIN ${PED}.aula_conteudo ac ON ac.ID_CONTEUDO = pc.LIG_ID_CONTEUDO JOIN ${PED}.aula a ON a.ID_AULA = ac.LIG_ID_AULA
				WHERE pc.LIG_ID_PAUTA = :pauta ORDER BY a.PRIORIDADE, ac.PRIORIDADE`, { pauta: r.pauta }).catch(() => []),
		]);
		const e = extra || {};
		return { ...r, ...e, justificativa: chamada.rtfParaTexto(e.justificativa), conteudos };
	},

	montar() { throw Object.assign(new Error('A reposição é agendada pela falta do aluno'), { status: 422 }); },
	usos: () => [],
	semUso: '',
	rotulos: {},
	paraLog: (r) => r,
	descricao: (r) => `${r.nome_aluno} - ${r.data}`,
};
