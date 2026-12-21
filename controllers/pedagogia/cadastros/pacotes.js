/*
 * Pedagogia > Cursos > Pacotes (tabela pacote do banco da Pedagogia). Regras do desktop (u_cadastropacote.pas,
 * u_dm_pacote.pas): descrição obrigatória (até 100) e sem repetir (UNQ_PACOTE_NOME); situação gravada como texto
 * 'True' (ativo) / 'False' (inativo); DATA_CADASTRO na inclusão e DATA_ALTERACAO na alteração. O registro 0
 * "INDEFINIDO" do desktop fica escondido (zeroOculto).
 * Em uso (não exclui): sub-pacotes do pacote (a chave do banco apagaria os sub-pacotes junto), cursos e disciplinas de
 * curso com o pacote, turmas e avaliações. "Lista de pacotes registrados" (relatório do desktop) = PDF da exportação.
 */

const T = 'p';
const ATIVO = `IF(${T}.SITUACAO = 'False', 'N', 'S')`;
const data = (coluna) => `NULLIF(${T}.${coluna}, '0000-00-00')`;
const qtd = (PED, tabela, condicao) => `(SELECT COUNT(*) FROM ${PED}.${tabela} WHERE ${condicao})`;

// Contagens mostradas na grid e usadas no filtro avançado (o banco vem da requisição: funções)
const SUBPACOTES = (PED) => qtd(PED, 'pacote_sub s', `s.LIG_ID_PACOTE = ${T}.ID_PACOTE AND s.ID_PACOTE_SUB <> 0`);
const CURSOS = (PED) => `(SELECT COUNT(DISTINCT cp.LIG_ID_CURSO) FROM ${PED}.curso_pacote cp WHERE cp.LIG_ID_PACOTE = ${T}.ID_PACOTE)`;
const DISCIPLINAS = (PED) => `(SELECT COUNT(DISTINCT cd.LIG_ID_DISCIPLINA) FROM ${PED}.curso_disciplina cd WHERE cd.LIG_ID_PACOTE = ${T}.ID_PACOTE)`;
const TURMAS = (PED) => qtd(PED, 'turma t', `t.LIG_ID_PACOTE = ${T}.ID_PACOTE`);

const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');

module.exports = {
	chave: 'pacotes',
	tela: 'pedagogia_pacotes',
	item: '1056',
	tabela: 'pacote',
	pk: 'ID_PACOTE',
	alias: T,
	zeroOculto: true,
	nome: { singular: 'pacote', plural: 'pacotes', artigo: 'o' },
	datas: { cadastro: 'DATA_CADASTRO', alteracao: 'DATA_ALTERACAO' },
	semUso: 'desmarque-o e exclua os demais, ou inative o pacote (ele continua nos cursos e turmas que já o usam)',

	select: ({ PED }) => `${T}.ID_PACOTE codigo, ${T}.DESCRICAO descricao, ${ATIVO} ativo,
		${data('DATA_CADASTRO')} data_cadastro, ${data('DATA_ALTERACAO')} data_alteracao, ${T}.id_saxweb id_saxweb,
		${SUBPACOTES(PED)} qtd_subpacotes, ${CURSOS(PED)} qtd_cursos, ${DISCIPLINAS(PED)} qtd_disciplinas, ${TURMAS(PED)} qtd_turmas`,
	busca: { textos: [`${T}.DESCRICAO`], codigos: [`${T}.ID_PACOTE`] },
	filtros: {
		ativo: (v) => (v === 'S' ? [`${T}.SITUACAO <> 'False'`] : v === 'N' ? [`${T}.SITUACAO = 'False'`] : null),
	},
	ordenacoes: {
		codigo: `${T}.ID_PACOTE`, descricao: `${T}.DESCRICAO`, ativo: 'ativo', data_cadastro: `${T}.DATA_CADASTRO`, data_alteracao: `${T}.DATA_ALTERACAO`,
		qtd_subpacotes: 'qtd_subpacotes', qtd_cursos: 'qtd_cursos', qtd_disciplinas: 'qtd_disciplinas', qtd_turmas: 'qtd_turmas',
	},
	ordemPadrao: 'descricao',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.ID_PACOTE` },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: `${T}.DESCRICAO` },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ATIVO },
		get qtd_subpacotes() { return { rotulo: 'Sub-pacotes do pacote', grupo: 'Uso', tipo: 'numero', sql: SUBPACOTES(banco()) }; },
		get qtd_cursos() { return { rotulo: 'Cursos com o pacote', grupo: 'Uso', tipo: 'numero', sql: CURSOS(banco()) }; },
		get qtd_disciplinas() { return { rotulo: 'Disciplinas ligadas ao pacote', grupo: 'Uso', tipo: 'numero', sql: DISCIPLINAS(banco()) }; },
		get qtd_turmas() { return { rotulo: 'Turmas do pacote', grupo: 'Uso', tipo: 'numero', sql: TURMAS(banco()) }; },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: data('DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Data de alteração', grupo: 'Datas', tipo: 'data', sql: data('DATA_ALTERACAO') },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Pacote', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		qtd_subpacotes: { rotulo: 'Sub-pacotes', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_subpacotes', ordem: 'qtd_subpacotes' },
		qtd_cursos: { rotulo: 'Cursos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_cursos', ordem: 'qtd_cursos' },
		qtd_disciplinas: { rotulo: 'Disciplinas', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_disciplinas', ordem: 'qtd_disciplinas' },
		qtd_turmas: { rotulo: 'Turmas', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_turmas', ordem: 'qtd_turmas' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	}),
	atalhos: [
		{ nome: 'Sem sub-pacotes', definicao: { op: 'E', itens: [{ campo: 'qtd_subpacotes', operador: 'igual', valor: 0 }] } },
		{ nome: 'Sem uso em cursos', definicao: { op: 'E', itens: [{ campo: 'qtd_cursos', operador: 'igual', valor: 0 }] } },
	],

	async montar(body, { v }) {
		return {
			dados: {
				DESCRICAO: v.texto('descricao', 'a descrição do pacote', { max: 100, obrigatorio: true }),
				SITUACAO: v.bruto('ativo') === 'N' ? 'False' : 'True',
			},
		};
	},
	unico: [{ colunas: ['DESCRICAO'], mensagem: 'Já existe um pacote com esta descrição' }],

	/** Sub-pacotes do pacote (visualização e prévia). */
	async detalhar(r, { consultar, PED }) {
		r.subpacotes = await consultar(`
			SELECT s.ID_PACOTE_SUB codigo, s.DESCRICAO descricao, IF(s.SITUACAO = 'False', 'N', 'S') ativo
			  FROM ${PED}.pacote_sub s WHERE s.LIG_ID_PACOTE = :codigo AND s.ID_PACOTE_SUB <> 0 ORDER BY s.DESCRICAO`, { codigo: r.codigo });
	},

	usos: ({ PED }) => [
		{ nome: 'sub-pacote(s) do pacote', sql: `SELECT COUNT(*) qtd FROM ${PED}.pacote_sub WHERE LIG_ID_PACOTE = :codigo AND ID_PACOTE_SUB <> 0` },
		{ nome: 'curso(s) com o pacote', sql: `SELECT COUNT(DISTINCT LIG_ID_CURSO) qtd FROM ${PED}.curso_pacote WHERE LIG_ID_PACOTE = :codigo` },
		{ nome: 'disciplina(s) de curso no pacote', sql: `SELECT COUNT(*) qtd FROM ${PED}.curso_disciplina WHERE LIG_ID_PACOTE = :codigo` },
		{ nome: 'turma(s)', sql: `SELECT COUNT(*) qtd FROM ${PED}.turma WHERE LIG_ID_PACOTE = :codigo` },
		{ nome: 'avaliação(ões)', sql: `SELECT COUNT(*) qtd FROM ${PED}.avaliacao_rel WHERE LIG_ID_PACOTE = :codigo` },
	],
	rotulos: { descricao: 'Descrição', ativo: 'Situação' },
	paraLog: (r) => ({ descricao: r.descricao, ativo: r.ativo === 'N' ? 'Inativo' : 'Ativo' }),
	descricao: (r) => r.descricao,
};
