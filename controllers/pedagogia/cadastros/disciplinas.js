/*
 * Pedagogia > Disciplinas: só a consulta (GET /disciplina), usada pela busca de disciplinas do cadastro de cursos
 * (public/dist/js/helpers/buscas/disciplina.js). O cadastro de disciplinas continua no SAX desktop (menu Disciplinas),
 * por isso esta definição não tem tela, gravação nem exclusão (rotas só de leitura em routes/pedagogia/disciplina.js).
 */

const T = 'd';
const ATIVO = `IF(${T}.SITUACAO = 'False', 'N', 'S')`;

module.exports = {
	chave: 'disciplinas',
	tabela: 'disciplina',
	pk: 'ID_DISCIPLINA',
	alias: T,
	somenteLeitura: true,
	nome: { singular: 'disciplina', plural: 'disciplinas', artigo: 'a' },

	select: ({ PED }) => `${T}.ID_DISCIPLINA codigo, ${T}.DESCRICAO descricao, ${T}.SIGLA sigla, ${T}.VALOR valor_hora, ${ATIVO} ativo,
		(SELECT COUNT(*) FROM ${PED}.aula a WHERE a.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA) qtd_aulas,
		(SELECT COALESCE(ROUND(SUM(TIME_TO_SEC(a.DURACAO)) / 60), 0) FROM ${PED}.aula a WHERE a.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA) carga_minutos,
		(SELECT COUNT(DISTINCT cd.LIG_ID_CURSO) FROM ${PED}.curso_disciplina cd WHERE cd.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA) qtd_cursos`,
	busca: { textos: [`${T}.DESCRICAO`, `${T}.SIGLA`], codigos: [`${T}.ID_DISCIPLINA`] },
	filtros: {
		ativo: (v) => (v === 'S' ? [`${T}.SITUACAO <> 'False'`] : v === 'N' ? [`${T}.SITUACAO = 'False'`] : null),
	},
	ordenacoes: { codigo: `${T}.ID_DISCIPLINA`, descricao: `${T}.DESCRICAO`, sigla: `${T}.SIGLA` },
	ordemPadrao: 'descricao',
	campos: () => ({}),
	colunas: () => ({}),
};
