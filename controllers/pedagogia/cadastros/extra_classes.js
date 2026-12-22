/*
 * Pedagogia > Atividade extra classe > Atividades (tabela extra_classe do banco da Pedagogia, com as aulas em
 * extra_classe_horario). Desktop: PEDAGOGICO/forms_consulta/u_consultaextraclasse.pas, forms_cadastro/
 * u_cadastroextraclasse.pas e data_module/u_dm_extra_classe.pas, com as decisões de 22/12/2026:
 *   - descrição obrigatória (até 100), tipo (status com "Atividade extra classe" no cadastro de status), responsável
 *     (colaborador), capacidade (0 = sem limite), valor (até 9.999.999.999,99), concluída (S/N), "Permitir registro de
 *     alunos" (só informação, como no desktop), ativa e observações (o desktop grava RTF: a tela recebe o texto);
 *   - ao menos uma aula, cada uma com data, início, fim (depois do início) e sala; duas aulas da atividade não se
 *     sobrepõem no mesmo dia;
 *   - aula de uma data que já tem chamada não sai nem muda de data (422);
 *   - sala ocupada (outra atividade, reposição de aula ou horário de turma naquele dia da semana) é só aviso: a gravação
 *     pede confirmação (409 precisa_confirmar em ../extra_classe_acoes.js) e não bloqueia;
 *   - empresa: a das salas das aulas (a tabela não guarda empresa). O usuário vê a atividade com aula numa empresa
 *     liberada a ele ou ainda sem aula; as salas oferecidas são só as das empresas liberadas;
 *   - excluir só a atividade sem matrícula e sem chamada (409; o caminho é inativar ou concluir). As aulas saem junto.
 * Permissão 463 - Extra Classe (.01 Consultar, .02 Novo, .03 Alterar, .04 Excluir, .05 Matricular, .06 Pauta/Chamada,
 * .07 Imprimir, .08 Matricular acima da capacidade).
 */

const filiais = require('../../../utils/filiais_usuario');
const { rtfParaTexto } = require('../../../utils/rtf_texto');
const prePauta = require('../../../services/pedagogia/pre_pauta');

const X = 'x';
const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');
const data = (coluna, a = X) => `DATE_FORMAT(NULLIF(${a}.${coluna}, '0000-00-00'), '%Y-%m-%d')`;
const NOME_EMPRESA = (e) => `COALESCE(NULLIF(TRIM(${e}.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(${e}.NOME_FANTASIA), ''), ${e}.RAZAO_SOCIAL)`;

// Matrícula ativa: SITUACAO 'True' ou nula (padrão da coluna)
const MAT_ATIVA = (m) => `IFNULL(${m}.SITUACAO, 'True') <> 'False'`;

// Contagens e datas das aulas
const EMPRESA = (PED, x = X) => `(SELECT MIN(se.LIG_ID_EMPRESA) FROM ${PED}.extra_classe_horario sh JOIN ${PED}.sala se ON se.ID_SALA = sh.LIG_ID_SALA
	WHERE sh.LIG_ID_EXTRA_CLASSE = ${x}.ID_EXTRA_CLASSE AND se.LIG_ID_EMPRESA > 0)`;
const MATRICULAS = (PED) => `(SELECT COUNT(*) FROM ${PED}.extra_classe_matricula m WHERE m.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE AND ${MAT_ATIVA('m')})`;
const AULAS = (PED) => `(SELECT COUNT(*) FROM ${PED}.extra_classe_horario h WHERE h.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE)`;
const PRIMEIRA = (PED) => `(SELECT DATE_FORMAT(MIN(h.DATA_ATIVIDADE), '%Y-%m-%d') FROM ${PED}.extra_classe_horario h WHERE h.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE)`;
const ULTIMA = (PED) => `(SELECT DATE_FORMAT(MAX(h.DATA_ATIVIDADE), '%Y-%m-%d') FROM ${PED}.extra_classe_horario h WHERE h.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE)`;
const PROXIMA = (PED) => `(SELECT DATE_FORMAT(MIN(h.DATA_ATIVIDADE), '%Y-%m-%d') FROM ${PED}.extra_classe_horario h WHERE h.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE AND h.DATA_ATIVIDADE >= CURDATE())`;
const CARGA = (PED) => `(SELECT COALESCE(ROUND(SUM(GREATEST(TIME_TO_SEC(TIMEDIFF(h.HORA_FINAL, h.HORA_INICIAL)), 0)) / 60), 0)
	FROM ${PED}.extra_classe_horario h WHERE h.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE)`;
// Datas de aula com chamada (alguma presença gravada para uma matrícula da atividade naquela data)
const CHAMADAS = (PED) => `(SELECT COUNT(DISTINCT p.DATA_AULA) FROM ${PED}.extra_classe_pauta p JOIN ${PED}.extra_classe_matricula m ON m.ID_MATRICULA = p.LIG_ID_MATRICULA
	WHERE m.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE)`;
const SALAS = (PED) => `(SELECT GROUP_CONCAT(DISTINCT s.DESCRICAO ORDER BY s.DESCRICAO SEPARATOR ', ') FROM ${PED}.extra_classe_horario h
	JOIN ${PED}.sala s ON s.ID_SALA = h.LIG_ID_SALA WHERE h.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE)`;
// Presença geral: presentes sobre as presenças gravadas
const PERC_PRESENCA = (PED) => `(SELECT ROUND(100 * SUM(p.PRESENCA = 'True') / NULLIF(SUM(p.PRESENCA IN ('True', 'False')), 0), 1)
	FROM ${PED}.extra_classe_pauta p JOIN ${PED}.extra_classe_matricula m ON m.ID_MATRICULA = p.LIG_ID_MATRICULA WHERE m.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE)`;
// Andamento pelas datas das aulas
const ANDAMENTO = (PED) => `CASE WHEN ${X}.CONCLUIDO = 'S' THEN 'CONCLUIDA' WHEN ${PRIMEIRA(PED)} IS NULL THEN 'SEM_AULAS'
	WHEN ${PRIMEIRA(PED)} > DATE_FORMAT(CURDATE(), '%Y-%m-%d') THEN 'A_INICIAR'
	WHEN ${ULTIMA(PED)} < DATE_FORMAT(CURDATE(), '%Y-%m-%d') THEN 'AULAS_ENCERRADAS' ELSE 'EM_ANDAMENTO' END`;
const ANDAMENTOS = { SEM_AULAS: 'Sem aulas', A_INICIAR: 'A iniciar', EM_ANDAMENTO: 'Em andamento', AULAS_ENCERRADAS: 'Aulas encerradas', CONCLUIDA: 'Concluída' };

const ROTULO_DIA = {
	DOMINGO: 'Domingo', 'SEGUNDA-FEIRA': 'Segunda-feira', 'TERCA-FEIRA': 'Terça-feira', 'QUARTA-FEIRA': 'Quarta-feira',
	'QUINTA-FEIRA': 'Quinta-feira', 'SEXTA-FEIRA': 'Sexta-feira', SABADO: 'Sábado',
};

const horaValida = (t) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(String(t || '').trim()) && Number(String(t).split(':')[0]) < 24 && Number(String(t).split(':')[1]) < 60;
const dataValida = (t) => /^\d{4}-\d{2}-\d{2}$/.test(String(t || '')) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) && String(t) >= '1900-01-01';
const dataBr = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('/') : '');
const moeda = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Textos latin1 no banco: caracteres fora dele (emoji etc.) viram "?" em vez de derrubar a gravação. */
const latin1 = (texto) => String(texto || '').replace(/[^\u0000-\u00ff]/gu, '?');
const hojeLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const diaDaSemana = (d) => prePauta.DIAS[new Date(`${String(d).slice(0, 10)}T12:00:00Z`).getUTCDay()];

/** Datas com chamada da atividade (texto AAAA-MM-DD). */
async function datasComChamada(consultar, PED, atividade) {
	const linhas = await consultar(`SELECT DISTINCT DATE_FORMAT(p.DATA_AULA, '%Y-%m-%d') data FROM ${PED}.extra_classe_pauta p
		JOIN ${PED}.extra_classe_matricula m ON m.ID_MATRICULA = p.LIG_ID_MATRICULA WHERE m.LIG_ID_EXTRA_CLASSE = :atividade`, { atividade });
	return new Set(linhas.map((l) => l.data));
}

/** Tipos de atividade: status com "Atividade extra classe" (mais os já gravados, para a atividade antiga manter o dela). */
const listaTipos = (consultar, PUB, PED) => consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto, COR cor,
	IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE' OR MOSTRAR_EXTRA_CLASSE <> 'True', 'N', 'S') ativo
	FROM ${PUB}.cad_status WHERE MOSTRAR_EXTRA_CLASSE = 'True' OR CODIGO IN (SELECT DISTINCT LIG_ID_STATUS FROM ${PED}.extra_classe) ORDER BY DESCRICAO`).catch(() => []);

const listaEmpresas = (consultar, PRI, cond) => consultar(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', ${NOME_EMPRESA('e')}) texto
	FROM ${PRI}.empresas e WHERE 1 = 1 ${cond} ORDER BY e.FILIAL`);

const usos = ({ PED }) => [
	{ nome: 'matrícula(s) (ativas ou inativas)', sql: `SELECT COUNT(*) qtd FROM ${PED}.extra_classe_matricula WHERE LIG_ID_EXTRA_CLASSE = :codigo` },
	{ nome: 'presença(s) lançada(s) na chamada', sql: `SELECT COUNT(*) qtd FROM ${PED}.extra_classe_pauta p JOIN ${PED}.extra_classe_matricula m ON m.ID_MATRICULA = p.LIG_ID_MATRICULA WHERE m.LIG_ID_EXTRA_CLASSE = :codigo` },
];

module.exports = {
	chave: 'extra_classes',
	tela: 'pedagogia_extra_classes',
	item: '463',
	tabela: 'extra_classe',
	pk: 'ID_EXTRA_CLASSE',
	alias: X,
	nome: { singular: 'atividade', plural: 'atividades', artigo: 'a' },
	datas: { cadastro: 'DATA_CADASTRO', alteracao: 'DATA_ALTERACAO' },
	semUso: 'desmarque-a e exclua as demais, ou inative ou marque como concluída (as matrículas e a chamada continuam registradas)',
	EMPRESA,
	MAT_ATIVA,
	ANDAMENTOS,
	ROTULO_DIA,
	datasComChamada,
	diaDaSemana,
	horaValida,
	dataValida,
	dataBr,
	latin1,
	hojeLocal,
	listaTipos,

	joins: ({ PUB }) => `LEFT JOIN ${PUB}.cad_status xt ON xt.CODIGO = ${X}.LIG_ID_STATUS
		LEFT JOIN ${PUB}.cad_vend xr ON xr.CODIGO = ${X}.LIG_ID_RESPONSAVEL`,
	/** Com aula numa empresa liberada ao usuário, ou ainda sem aula. */
	async restricao(req) {
		const lista = await filiais.permitidas(req);
		if (lista === null) return '';
		const PED = banco();
		const semAula = `NOT EXISTS (SELECT 1 FROM ${PED}.extra_classe_horario rh WHERE rh.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE)`;
		if (!lista.length) return ` AND ${semAula}`;
		return ` AND (${semAula} OR EXISTS (SELECT 1 FROM ${PED}.extra_classe_horario rh JOIN ${PED}.sala rs ON rs.ID_SALA = rh.LIG_ID_SALA
			WHERE rh.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE AND rs.LIG_ID_EMPRESA IN (${lista.join(',')})))`;
	},

	select: ({ PED, PRI }) => `${X}.ID_EXTRA_CLASSE codigo, ${X}.DESCRICAO descricao, ${X}.LIG_ID_STATUS tipo, IFNULL(TRIM(xt.DESCRICAO), '') nome_tipo, IFNULL(xt.COR, 0) cor_status,
		${X}.LIG_ID_RESPONSAVEL responsavel, IFNULL(xr.NOME, '') nome_responsavel, ${X}.CAPACIDADE capacidade, ${X}.VALOR valor,
		IF(${X}.PERMITE_ALUNO = 'True', 'S', 'N') permite_aluno, IF(${X}.SITUACAO = 'False', 'N', 'S') ativo, IF(${X}.CONCLUIDO = 'S', 'S', 'N') concluido,
		${X}.OBS_GERAL obs, ${data('DATA_CADASTRO')} data_cadastro, ${data('DATA_ALTERACAO')} data_alteracao,
		${EMPRESA(PED)} empresa, (SELECT ${NOME_EMPRESA('xe')} FROM ${PRI}.empresas xe WHERE xe.FILIAL = ${EMPRESA(PED)}) nome_empresa,
		${MATRICULAS(PED)} qtd_matriculas, ${AULAS(PED)} qtd_aulas, ${CHAMADAS(PED)} qtd_chamadas, ${CARGA(PED)} carga_minutos,
		${PRIMEIRA(PED)} primeira_aula, ${ULTIMA(PED)} ultima_aula, ${PROXIMA(PED)} proxima_aula, ${ANDAMENTO(PED)} andamento`,
	busca: { textos: [`${X}.DESCRICAO`, 'xt.DESCRICAO', 'xr.NOME'], codigos: [`${X}.ID_EXTRA_CLASSE`] },
	filtros: {
		concluido: (v) => (['S', 'N'].includes(v) ? [v === 'S' ? `${X}.CONCLUIDO = 'S'` : `IFNULL(${X}.CONCLUIDO, 'N') <> 'S'`] : null),
		ativo: (v) => (['S', 'N'].includes(v) ? [v === 'S' ? `${X}.SITUACAO <> 'False'` : `${X}.SITUACAO = 'False'`] : null),
		tipo: (v) => (/^\d+$/.test(v) ? [`${X}.LIG_ID_STATUS = :filtro_tipo`, { filtro_tipo: Number(v) }] : null),
		responsavel: (v) => (/^\d+$/.test(v) ? [`${X}.LIG_ID_RESPONSAVEL = :filtro_responsavel`, { filtro_responsavel: Number(v) }] : null),
		empresa: (v) => (/^\d+$/.test(v) ? [`EXISTS (SELECT 1 FROM ${banco()}.extra_classe_horario fh JOIN ${banco()}.sala fs ON fs.ID_SALA = fh.LIG_ID_SALA
			WHERE fh.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE AND fs.LIG_ID_EMPRESA = :filtro_empresa)`, { filtro_empresa: Number(v) }] : null),
		sala: (v) => (/^\d+$/.test(v) ? [`EXISTS (SELECT 1 FROM ${banco()}.extra_classe_horario fh WHERE fh.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE AND fh.LIG_ID_SALA = :filtro_sala)`, { filtro_sala: Number(v) }] : null),
	},
	ordenacoes: {
		codigo: `${X}.ID_EXTRA_CLASSE`, descricao: `${X}.DESCRICAO`, nome_tipo: 'nome_tipo', nome_responsavel: 'nome_responsavel', capacidade: `${X}.CAPACIDADE`,
		valor: `${X}.VALOR`, qtd_matriculas: 'qtd_matriculas', qtd_aulas: 'qtd_aulas', qtd_chamadas: 'qtd_chamadas', carga_minutos: 'carga_minutos',
		primeira_aula: 'primeira_aula', ultima_aula: 'ultima_aula', proxima_aula: 'proxima_aula', andamento: 'andamento', nome_empresa: 'nome_empresa',
		concluido: `${X}.CONCLUIDO`, ativo: 'ativo', permite_aluno: 'permite_aluno', data_cadastro: `${X}.DATA_CADASTRO`, data_alteracao: `${X}.DATA_ALTERACAO`,
	},
	ordemPadrao: 'descricao',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${X}.ID_EXTRA_CLASSE` },
		descricao: { rotulo: 'Descrição da atividade', grupo: 'Identificação', tipo: 'texto', sql: `${X}.DESCRICAO` },
		tipo: { rotulo: 'Tipo de atividade', grupo: 'Identificação', tipo: 'lista', sql: `${X}.LIG_ID_STATUS` },
		responsavel: { rotulo: 'Responsável', grupo: 'Identificação', tipo: 'lista', sql: `${X}.LIG_ID_RESPONSAVEL` },
		get empresa() { return { rotulo: 'Empresa (das salas)', grupo: 'Identificação', tipo: 'lista', sql: EMPRESA(banco()) }; },
		capacidade: { rotulo: 'Capacidade', grupo: 'Matrículas', tipo: 'numero', sql: `${X}.CAPACIDADE`, ajuda: '0 = sem limite.' },
		get qtd_matriculas() { return { rotulo: 'Matrículas ativas', grupo: 'Matrículas', tipo: 'numero', sql: MATRICULAS(banco()) }; },
		get vagas() { return { rotulo: 'Vagas livres', grupo: 'Matrículas', tipo: 'numero', sql: `IF(${X}.CAPACIDADE > 0, ${X}.CAPACIDADE - ${MATRICULAS(banco())}, NULL)`, ajuda: 'Capacidade menos as matrículas ativas (sem capacidade fica vazia).' }; },
		valor: { rotulo: 'Valor', grupo: 'Identificação', tipo: 'numero', sql: `${X}.VALOR` },
		permite_aluno: { rotulo: 'Permite registro de alunos', grupo: 'Matrículas', tipo: 'sn', sql: `IF(${X}.PERMITE_ALUNO = 'True', 'S', 'N')` },
		concluido: { rotulo: 'Concluída', grupo: 'Situação', tipo: 'sn', sql: `IF(${X}.CONCLUIDO = 'S', 'S', 'N')` },
		ativo: { rotulo: 'Ativa', grupo: 'Situação', tipo: 'sn', sql: `IF(${X}.SITUACAO = 'False', 'N', 'S')` },
		get andamento() { return { rotulo: 'Andamento', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: ANDAMENTO(banco()) }; },
		get qtd_aulas() { return { rotulo: 'Aulas', grupo: 'Aulas', tipo: 'numero', sql: AULAS(banco()) }; },
		get qtd_chamadas() { return { rotulo: 'Aulas com chamada', grupo: 'Aulas', tipo: 'numero', sql: CHAMADAS(banco()) }; },
		get carga_minutos() { return { rotulo: 'Carga horária (minutos)', grupo: 'Aulas', tipo: 'numero', sql: CARGA(banco()), ajuda: 'Soma das aulas, em minutos (60 = 1 hora).' }; },
		get primeira_aula() { return { rotulo: 'Primeira aula', grupo: 'Aulas', tipo: 'data', sql: PRIMEIRA(banco()) }; },
		get ultima_aula() { return { rotulo: 'Última aula', grupo: 'Aulas', tipo: 'data', sql: ULTIMA(banco()) }; },
		get proxima_aula() { return { rotulo: 'Próxima aula', grupo: 'Aulas', tipo: 'data', sql: PROXIMA(banco()) }; },
		get sala() {
			return {
				rotulo: 'Sala', grupo: 'Aulas', tipo: 'lista',
				sql: `(SELECT GROUP_CONCAT(DISTINCT x2.LIG_ID_SALA) FROM ${banco()}.extra_classe_horario x2 WHERE x2.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE)`,
				semValor: `NOT EXISTS (SELECT 1 FROM ${banco()}.extra_classe_horario x2 WHERE x2.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE)`,
				emLista: (valores) => `EXISTS (SELECT 1 FROM ${banco()}.extra_classe_horario x2 WHERE x2.LIG_ID_EXTRA_CLASSE = ${X}.ID_EXTRA_CLASSE AND x2.LIG_ID_SALA IN (${valores}))`,
			};
		},
		get perc_presenca() { return { rotulo: '% de presença', grupo: 'Aulas', tipo: 'numero', sql: PERC_PRESENCA(banco()) }; },
		obs: { rotulo: 'Observações', grupo: 'Identificação', tipo: 'texto', sql: `IFNULL(${X}.OBS_GERAL, '')` },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: data('DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Data de alteração', grupo: 'Datas', tipo: 'data', sql: data('DATA_ALTERACAO') },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Atividade', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		nome_tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'status', padrao: true, dado: 'nome_tipo', ordem: 'nome_tipo' },
		nome_responsavel: { rotulo: 'Responsável', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'nome_responsavel', ordem: 'nome_responsavel' },
		nome_empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'nome_empresa', ordem: 'nome_empresa' },
		get salas() { return { rotulo: 'Salas', grupo: 'Aulas', tipo: 'texto', sql: `IFNULL(${SALAS(banco())}, '')` }; },
		primeira_aula: { rotulo: 'Primeira aula', grupo: 'Aulas', tipo: 'data', padrao: true, dado: 'primeira_aula', ordem: 'primeira_aula' },
		ultima_aula: { rotulo: 'Última aula', grupo: 'Aulas', tipo: 'data', dado: 'ultima_aula', ordem: 'ultima_aula' },
		proxima_aula: { rotulo: 'Próxima aula', grupo: 'Aulas', tipo: 'data', dado: 'proxima_aula', ordem: 'proxima_aula' },
		qtd_aulas: { rotulo: 'Aulas', grupo: 'Aulas', tipo: 'numero', dado: 'qtd_aulas', ordem: 'qtd_aulas' },
		qtd_chamadas: { rotulo: 'Com chamada', grupo: 'Aulas', tipo: 'numero', dado: 'qtd_chamadas', ordem: 'qtd_chamadas' },
		carga_minutos: { rotulo: 'Carga horária', grupo: 'Aulas', tipo: 'horas', dado: 'carga_minutos', ordem: 'carga_minutos' },
		qtd_matriculas: { rotulo: 'Matrículas', grupo: 'Matrículas', tipo: 'ocupacao', padrao: true, dado: 'qtd_matriculas', ordem: 'qtd_matriculas' },
		capacidade: { rotulo: 'Capacidade', grupo: 'Matrículas', tipo: 'numero', dado: 'capacidade', ordem: 'capacidade' },
		permite_aluno: { rotulo: 'Permite alunos', grupo: 'Matrículas', tipo: 'sn', dado: 'permite_aluno', ordem: 'permite_aluno' },
		get perc_presenca() { return { rotulo: '% presença', grupo: 'Aulas', tipo: 'percentual', sql: PERC_PRESENCA(banco()) }; },
		valor: { rotulo: 'Valor', grupo: 'Identificação', tipo: 'moeda', dado: 'valor', ordem: 'valor' },
		andamento: { rotulo: 'Andamento', grupo: 'Situação', tipo: 'andamento_extra', padrao: true, dado: 'andamento', ordem: 'andamento' },
		ativo: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		obs: { rotulo: 'Observações', grupo: 'Identificação', tipo: 'texto', dado: 'obs' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	}),
	atalhos: [
		{ nome: 'Em andamento', definicao: { op: 'E', itens: [{ campo: 'andamento', operador: 'em', valor: ['EM_ANDAMENTO'] }] } },
		{ nome: 'A iniciar', definicao: { op: 'E', itens: [{ campo: 'andamento', operador: 'em', valor: ['A_INICIAR'] }] } },
		{ nome: 'Aulas encerradas e não concluídas', definicao: { op: 'E', itens: [{ campo: 'andamento', operador: 'em', valor: ['AULAS_ENCERRADAS'] }] } },
		{ nome: 'Com vagas', definicao: { op: 'E', itens: [{ campo: 'vagas', operador: 'maior', valor: 0 }] } },
		{ nome: 'Sem matrículas', definicao: { op: 'E', itens: [{ campo: 'qtd_matriculas', operador: 'igual', valor: 0 }] } },
	],

	/** Linha da listagem: observação em texto (o desktop grava RTF) e números. */
	linha(r) {
		r.obs = rtfParaTexto(r.obs || '');
		['capacidade', 'qtd_matriculas', 'qtd_aulas', 'qtd_chamadas', 'carga_minutos', 'tipo', 'responsavel'].forEach((c) => { r[c] = Number(r[c]) || 0; });
		r.valor = Number(r.valor) || 0;
		return r;
	},

	/** Listas da tela: tipos (status de extra classe), salas e empresas liberadas. */
	async opcoes({ consultar, PED, PRI, PUB }, req) {
		const [tipos, salas, empresas, responsaveis] = await Promise.all([
			listaTipos(consultar, PUB, PED),
			consultar(`SELECT s.ID_SALA valor, s.DESCRICAO texto, s.LIG_ID_EMPRESA empresa, IF(s.SITUACAO = 'False', 'N', 'S') ativo
				FROM ${PED}.sala s WHERE 1 = 1 ${await filiais.condicao(req, 's.LIG_ID_EMPRESA')} ORDER BY s.DESCRICAO`).catch(() => []),
			listaEmpresas(consultar, PRI, await filiais.condicao(req, 'e.FILIAL')),
			consultar(`SELECT DISTINCT v.CODIGO valor, v.NOME texto FROM ${PED}.extra_classe x JOIN ${PUB}.cad_vend v ON v.CODIGO = x.LIG_ID_RESPONSAVEL ORDER BY v.NOME`).catch(() => []),
		]);
		return { tipos, salas, empresas, responsaveis };
	},
	async opcoesFiltro(c, req) {
		const o = await module.exports.opcoes(c, req);
		const lista = (l) => l.map((x) => ({ valor: String(x.valor), texto: x.texto }));
		return {
			tipo: lista(o.tipos), responsavel: lista(o.responsaveis), sala: lista(o.salas), empresa: lista(o.empresas),
			andamento: Object.entries(ANDAMENTOS).map(([valor, texto]) => ({ valor, texto })),
		};
	},

	/** Aulas (com sala e se a data tem chamada) para o formulário, a prévia e o log; observação em texto. */
	async detalhar(r, { consultar, PED }) {
		const [aulas, chamadas] = await Promise.all([
			consultar(`SELECT h.ID_REGISTRO codigo, DATE_FORMAT(h.DATA_ATIVIDADE, '%Y-%m-%d') data, TIME_FORMAT(h.HORA_INICIAL, '%H:%i') inicio,
				TIME_FORMAT(h.HORA_FINAL, '%H:%i') fim, h.LIG_ID_SALA sala, IFNULL(s.DESCRICAO, '') nome_sala, s.LIG_ID_EMPRESA empresa_sala
				FROM ${PED}.extra_classe_horario h LEFT JOIN ${PED}.sala s ON s.ID_SALA = h.LIG_ID_SALA
				WHERE h.LIG_ID_EXTRA_CLASSE = :codigo ORDER BY h.DATA_ATIVIDADE, h.HORA_INICIAL`, { codigo: r.codigo }),
			datasComChamada(consultar, PED, r.codigo),
		]);
		r.aulas = aulas.map((a) => ({ ...a, sala: Number(a.sala) || 0, com_chamada: chamadas.has(a.data) ? 'S' : 'N' }));
		module.exports.linha(r);
	},

	/** Prévia: próximas aulas, matrículas ativas com a presença de cada uma e o resumo da frequência. */
	async resumo(r, { consultar, PED, PUB }) {
		const matriculas = await consultar(`SELECT m.ID_MATRICULA matricula, m.LIG_ID_PESSOA pessoa, IFNULL(c.NOME, '') nome, IFNULL(c.CELULAR, '') celular,
			SUM(p.PRESENCA = 'True') presencas, SUM(p.PRESENCA = 'False') faltas
			FROM ${PED}.extra_classe_matricula m LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = m.LIG_ID_PESSOA
			LEFT JOIN ${PED}.extra_classe_pauta p ON p.LIG_ID_MATRICULA = m.ID_MATRICULA
			WHERE m.LIG_ID_EXTRA_CLASSE = :codigo AND ${MAT_ATIVA('m')} GROUP BY m.ID_MATRICULA ORDER BY c.NOME LIMIT 200`, { codigo: r.codigo }).catch(() => []);
		const hoje = hojeLocal();
		const proximas = (r.aulas || []).filter((a) => a.data >= hoje).slice(0, 5);
		const presencas = matriculas.reduce((s, m) => s + Number(m.presencas || 0), 0);
		const faltas = matriculas.reduce((s, m) => s + Number(m.faltas || 0), 0);
		return {
			...r, matriculas: matriculas.map((m) => ({ ...m, presencas: Number(m.presencas) || 0, faltas: Number(m.faltas) || 0 })), proximas,
			perc_presenca: presencas + faltas ? Math.round((1000 * presencas) / (presencas + faltas)) / 10 : null,
		};
	},

	async montar(body, { v, consultar, PED, PUB, req, atual, codigoAtual }) {
		const dados = {
			DESCRICAO: v.texto('descricao', 'a descrição da atividade', { max: 100, obrigatorio: true }),
			LIG_ID_STATUS: v.inteiro('tipo', 'o tipo de atividade', { min: 1, obrigatorio: true }),
			LIG_ID_RESPONSAVEL: v.inteiro('responsavel', 'o responsável', { min: 1, obrigatorio: true }),
			CAPACIDADE: v.inteiro('capacidade', 'a capacidade', { min: 0, max: 99999, obrigatorio: true }),
			PERMITE_ALUNO: v.sn('permite_aluno', 'N') === 'S' ? 'True' : 'False',
			SITUACAO: v.sn('ativo', 'S') === 'N' ? 'False' : 'True',
			CONCLUIDO: v.sn('concluido', 'N'),
		};
		// Valor em reais (vírgula ou ponto)
		const bruto = v.bruto('valor');
		const valor = bruto === '' ? 0 : Number(bruto.includes(',') ? bruto.replace(/\./g, '').replace(',', '.') : bruto);
		if (!Number.isFinite(valor) || valor < 0 || valor > 9999999999.99) v.problema('O valor deve ser um número de 0 a 9.999.999.999,99');
		dados.VALOR = Number.isFinite(valor) && valor >= 0 ? Math.round(valor * 100) / 100 : 0;
		const obs = v.bruto('obs');
		if (obs.length > 5000) v.problema('As observações devem ter até 5.000 caracteres');
		dados.OBS_GERAL = latin1(obs.slice(0, 5000));

		if (dados.LIG_ID_STATUS) {
			const [s] = await consultar(`SELECT CODIGO, MOSTRAR_EXTRA_CLASSE extra FROM ${PUB}.cad_status WHERE CODIGO = :s`, { s: dados.LIG_ID_STATUS });
			if (!s) v.problema(`O tipo de atividade ${dados.LIG_ID_STATUS} não existe`);
			else if (s.extra !== 'True' && !(atual && Number(atual.tipo) === dados.LIG_ID_STATUS)) {
				v.problema('O tipo escolhido não é um status de atividade extra classe (Cadastros > Status, opção "Atividade extra classe")');
			}
		}
		if (dados.LIG_ID_RESPONSAVEL) {
			const [p] = await consultar(`SELECT CODIGO FROM ${PUB}.cad_vend WHERE CODIGO = :p`, { p: dados.LIG_ID_RESPONSAVEL });
			if (!p) v.problema(`O responsável ${dados.LIG_ID_RESPONSAVEL} não existe`);
		}

		// ---- aulas ----
		const pedidos = v.lista('aulas');
		if (!pedidos.length) v.problema('Inclua ao menos uma aula (data, início, fim e sala)');
		const aulas = [];
		const salas = new Map();
		const existentes = new Map(((atual && atual.aulas) || []).map((a) => [Number(a.codigo), a]));
		const usados = new Set();
		for (const [i, a] of pedidos.entries()) {
			const linha = `Aula ${i + 1}`;
			const dia = String((a && a.data) || '').slice(0, 10);
			const ini = String((a && a.inicio) || '').trim().slice(0, 5);
			const fim = String((a && a.fim) || '').trim().slice(0, 5);
			const sala = parseInt(a && a.sala, 10) || 0;
			if (!dataValida(dia)) v.problema(`${linha}: informe a data`);
			if (!horaValida(ini) || !horaValida(fim)) v.problema(`${linha}: informe o início e o fim (horas:minutos)`);
			else if (prePauta.minutos(fim) <= prePauta.minutos(ini)) v.problema(`${linha}: o fim deve ser depois do início`);
			if (!sala) v.problema(`${linha}: escolha a sala`);
			else {
				if (!salas.has(sala)) salas.set(sala, (await consultar(`SELECT ID_SALA, LIG_ID_EMPRESA empresa, DESCRICAO nome FROM ${PED}.sala WHERE ID_SALA = :s`, { s: sala }))[0] || null);
				const s = salas.get(sala);
				const mesmaSala = existentes.get(parseInt(a && a.codigo, 10) || 0);
				if (!s) v.problema(`${linha}: a sala ${sala} não existe`);
				else if (!(mesmaSala && Number(mesmaSala.sala) === sala) && !(await filiais.liberada(req, s.empresa))) {
					v.problema(`${linha}: a sala ${s.nome} é de uma empresa não liberada para você (Colaboradores > Liberação de filial)`);
				}
			}
			const sobreposta = aulas.find((o) => o.data === dia && prePauta.minutos(o.inicio) < prePauta.minutos(fim) && prePauta.minutos(o.fim) > prePauta.minutos(ini));
			if (sobreposta && dataValida(dia) && horaValida(ini) && horaValida(fim)) v.problema(`${linha}: sobrepõe outra aula da atividade em ${dataBr(dia)} (${sobreposta.inicio}–${sobreposta.fim})`);
			let codigo = atual ? parseInt(a && a.codigo, 10) || 0 : 0;
			if (codigo && (!existentes.has(codigo) || usados.has(codigo))) codigo = 0;
			if (codigo) usados.add(codigo);
			aulas.push({ codigo, data: dia, inicio: ini, fim, sala });
		}
		// Aula de data com chamada não sai nem muda de data
		if (atual) {
			const chamadas = await datasComChamada(consultar, PED, codigoAtual);
			for (const [codigo, a] of existentes) {
				if (!chamadas.has(a.data)) continue;
				const nova = aulas.find((x) => x.codigo === codigo);
				if (!nova) v.problema(`A aula de ${dataBr(a.data)} já tem chamada e não pode ser removida`);
				else if (nova.data !== a.data) v.problema(`A aula de ${dataBr(a.data)} já tem chamada e não pode mudar de data`);
			}
		}
		return { dados, listas: { aulas } };
	},

	/** Aulas gravadas no lugar: altera as que vieram com código, inclui as novas e remove as que saíram. */
	async gravarListas(codigo, { aulas }, { executar, PED }, { novo, atual } = {}) {
		const manter = new Set(aulas.filter((a) => a.codigo).map((a) => a.codigo));
		const sair = novo ? [] : ((atual && atual.aulas) || []).map((a) => Number(a.codigo)).filter((id) => !manter.has(id));
		if (sair.length) await executar(`DELETE FROM ${PED}.extra_classe_horario WHERE LIG_ID_EXTRA_CLASSE = :codigo AND ID_REGISTRO IN (:sair)`, { codigo, sair });
		for (const a of aulas) {
			const valores = { codigo, id: a.codigo, sala: a.sala, data: a.data, inicio: `${a.inicio}:00`, fim: `${a.fim}:00` };
			if (a.codigo) {
				await executar(`UPDATE ${PED}.extra_classe_horario SET LIG_ID_SALA = :sala, DATA_ATIVIDADE = :data, HORA_INICIAL = :inicio, HORA_FINAL = :fim
					WHERE ID_REGISTRO = :id AND LIG_ID_EXTRA_CLASSE = :codigo`, valores);
			} else {
				await executar(`INSERT INTO ${PED}.extra_classe_horario (LIG_ID_EXTRA_CLASSE, LIG_ID_SALA, DATA_ATIVIDADE, HORA_INICIAL, HORA_FINAL, DATA_CADASTRO)
					VALUES (:codigo, :sala, :data, :inicio, :fim, CURDATE())`, valores);
			}
		}
	},

	usos,
	rotulos: {
		descricao: 'Descrição', tipo: 'Tipo de atividade', responsavel: 'Responsável', capacidade: 'Capacidade', valor: 'Valor',
		permite_aluno: 'Permite registro de alunos', ativo: 'Ativa', concluido: 'Concluída', obs: 'Observações', aulas: 'Aulas',
		chamada: 'Chamada',
	},
	paraLog: (r) => ({
		descricao: r.descricao, tipo: r.nome_tipo || '', responsavel: r.nome_responsavel || '', capacidade: String(r.capacidade || 0),
		valor: moeda(r.valor), permite_aluno: r.permite_aluno === 'S' ? 'Sim' : 'Não', ativo: r.ativo === 'N' ? 'Não' : 'Sim',
		concluido: r.concluido === 'S' ? 'Sim' : 'Não', obs: r.obs || '',
		aulas: (r.aulas || []).map((a) => `${dataBr(a.data)} ${a.inicio}–${a.fim}, ${a.nome_sala}`).join('; '),
	}),
	descricao: (r) => `${r.descricao}${r.nome_tipo ? ` - ${r.nome_tipo}` : ''}`,
};
