/*
 * Pedagogia > Cursos > Sub-pacotes (tabela pacote_sub do banco da Pedagogia). Regras do desktop
 * (u_cadastropacotesub.pas, u_dm_pacotesub.pas): pacote e descrição obrigatórios; situação 'True'/'False';
 * DATA_CADASTRO na inclusão e DATA_ALTERACAO na alteração. A web também não deixa repetir a descrição no mesmo pacote
 * (sem diferenciar maiúsculas; algumas bases já têm repetidos, que continuam como estão) e não troca o pacote de um
 * sub-pacote já usado em cursos ou turmas (o vínculo do curso guarda o par pacote + sub-pacote).
 * O registro 0 "INDEFINIDO" do desktop fica escondido (zeroOculto).
 */

const T = 's';
const ATIVO = `IF(${T}.SITUACAO = 'False', 'N', 'S')`;
const data = (coluna) => `NULLIF(${T}.${coluna}, '0000-00-00')`;

const CURSOS = (PED) => `(SELECT COUNT(DISTINCT cp.LIG_ID_CURSO) FROM ${PED}.curso_pacote cp WHERE cp.LIG_ID_PACOTESUB = ${T}.ID_PACOTE_SUB)`;
const DISCIPLINAS = (PED) => `(SELECT COUNT(DISTINCT cd.LIG_ID_DISCIPLINA) FROM ${PED}.curso_disciplina cd WHERE cd.LIG_ID_PACOTESUB = ${T}.ID_PACOTE_SUB)`;
const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');

// Usos que impedem excluir e trocar o pacote
const usos = ({ PED }) => [
	{ nome: 'curso(s) com o sub-pacote', sql: `SELECT COUNT(DISTINCT LIG_ID_CURSO) qtd FROM ${PED}.curso_pacote WHERE LIG_ID_PACOTESUB = :codigo` },
	{ nome: 'disciplina(s) de curso no sub-pacote', sql: `SELECT COUNT(*) qtd FROM ${PED}.curso_disciplina WHERE LIG_ID_PACOTESUB = :codigo` },
	{ nome: 'horário(s) de turma', sql: `SELECT COUNT(*) qtd FROM ${PED}.turma_horario WHERE LIG_ID_SUBPACOTE = :codigo` },
];

module.exports = {
	chave: 'sub_pacotes',
	tela: 'pedagogia_sub_pacotes',
	item: '1056',
	tabela: 'pacote_sub',
	pk: 'ID_PACOTE_SUB',
	alias: T,
	zeroOculto: true,
	nome: { singular: 'sub-pacote', plural: 'sub-pacotes', artigo: 'o' },
	datas: { cadastro: 'DATA_CADASTRO', alteracao: 'DATA_ALTERACAO' },
	semUso: 'desmarque-o e exclua os demais, ou inative o sub-pacote (ele continua nos cursos que já o usam)',

	joins: ({ PED }) => `LEFT JOIN ${PED}.pacote p ON p.ID_PACOTE = ${T}.LIG_ID_PACOTE`,
	select: ({ PED }) => `${T}.ID_PACOTE_SUB codigo, ${T}.DESCRICAO descricao, ${ATIVO} ativo, ${T}.LIG_ID_PACOTE pacote,
		IFNULL(p.DESCRICAO, '') nome_pacote, IF(p.SITUACAO = 'False', 'N', 'S') pacote_ativo,
		${data('DATA_CADASTRO')} data_cadastro, ${data('DATA_ALTERACAO')} data_alteracao,
		${CURSOS(PED)} qtd_cursos, ${DISCIPLINAS(PED)} qtd_disciplinas`,
	busca: { textos: [`${T}.DESCRICAO`, 'p.DESCRICAO'], codigos: [`${T}.ID_PACOTE_SUB`] },
	filtros: {
		ativo: (v) => (v === 'S' ? [`${T}.SITUACAO <> 'False'`] : v === 'N' ? [`${T}.SITUACAO = 'False'`] : null),
		pacote: (v) => (/^\d+$/.test(v) ? [`${T}.LIG_ID_PACOTE = :filtro_pacote`, { filtro_pacote: Number(v) }] : null),
	},
	ordenacoes: {
		codigo: `${T}.ID_PACOTE_SUB`, descricao: `${T}.DESCRICAO`, nome_pacote: 'p.DESCRICAO', ativo: 'ativo',
		data_cadastro: `${T}.DATA_CADASTRO`, data_alteracao: `${T}.DATA_ALTERACAO`, qtd_cursos: 'qtd_cursos', qtd_disciplinas: 'qtd_disciplinas',
	},
	ordemPadrao: 'nome_pacote',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.ID_PACOTE_SUB` },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: `${T}.DESCRICAO` },
		pacote: { rotulo: 'Pacote', grupo: 'Identificação', tipo: 'lista', sql: `${T}.LIG_ID_PACOTE` },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ATIVO },
		get qtd_cursos() { return { rotulo: 'Cursos com o sub-pacote', grupo: 'Uso', tipo: 'numero', sql: CURSOS(banco()) }; },
		get qtd_disciplinas() { return { rotulo: 'Disciplinas ligadas ao sub-pacote', grupo: 'Uso', tipo: 'numero', sql: DISCIPLINAS(banco()) }; },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: data('DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Data de alteração', grupo: 'Datas', tipo: 'data', sql: data('DATA_ALTERACAO') },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Sub-pacote', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		nome_pacote: { rotulo: 'Pacote', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'nome_pacote', ordem: 'nome_pacote' },
		qtd_cursos: { rotulo: 'Cursos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_cursos', ordem: 'qtd_cursos' },
		qtd_disciplinas: { rotulo: 'Disciplinas', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_disciplinas', ordem: 'qtd_disciplinas' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	}),
	atalhos: [
		{ nome: 'Sem uso em cursos', definicao: { op: 'E', itens: [{ campo: 'qtd_cursos', operador: 'igual', valor: 0 }] } },
	],

	/** Pacotes para o formulário e o filtro (o inativo só aparece para quem já o usa: campo ativo). */
	async opcoes({ consultar, PED }) {
		const pacotes = await consultar(`SELECT ID_PACOTE valor, DESCRICAO texto, IF(SITUACAO = 'False', 'N', 'S') ativo
			FROM ${PED}.pacote WHERE ID_PACOTE <> 0 ORDER BY DESCRICAO`);
		return { pacotes };
	},
	async opcoesFiltro({ consultar, PED }) {
		const pacotes = await consultar(`SELECT ID_PACOTE valor, DESCRICAO texto FROM ${PED}.pacote WHERE ID_PACOTE <> 0 ORDER BY DESCRICAO`);
		return { pacote: pacotes.map((p) => ({ valor: String(p.valor), texto: p.texto })) };
	},

	async montar(body, { v, consultar, PED, codigoAtual, atual }) {
		const descricao = v.texto('descricao', 'a descrição do sub-pacote', { max: 100, obrigatorio: true });
		const pacote = parseInt(v.bruto('pacote'), 10) || 0;
		if (!pacote) v.problema('Escolha o pacote');
		else {
			const [p] = await consultar(`SELECT SITUACAO s FROM ${PED}.pacote WHERE ID_PACOTE = :codigo`, { codigo: pacote });
			if (!p) v.problema(`Pacote: código ${pacote} não encontrado`);
			// Pacote inativo só fica no sub-pacote que já era dele
			else if (p.s === 'False' && !(atual && Number(atual.pacote) === pacote)) v.problema('O pacote escolhido está inativo: ative-o em Pacotes ou escolha outro');
		}
		// Troca de pacote de um sub-pacote em uso deixaria cursos com o par pacote + sub-pacote errado
		if (codigoAtual && atual && pacote && Number(atual.pacote) !== pacote) {
			const emUso = [];
			for (const uso of usos({ PED })) {
				const [linha] = await consultar(uso.sql, { codigo: codigoAtual }).catch(() => [{ qtd: 0 }]);
				if (Number(linha && linha.qtd)) emUso.push(`${Number(linha.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
			}
			if (emUso.length) v.problema(`O pacote deste sub-pacote não pode ser trocado porque ele está em uso (${emUso.join(', ')}); cadastre um sub-pacote novo no outro pacote`);
		}
		return { dados: { LIG_ID_PACOTE: pacote, DESCRICAO: descricao, SITUACAO: v.bruto('ativo') === 'N' ? 'False' : 'True' } };
	},
	unico: [{ colunas: ['LIG_ID_PACOTE', 'DESCRICAO'], mensagem: 'Já existe um sub-pacote com esta descrição no mesmo pacote' }],

	usos,
	rotulos: { descricao: 'Descrição', pacote: 'Pacote', ativo: 'Situação' },
	paraLog: (r) => ({ descricao: r.descricao, pacote: r.pacote ? `${r.pacote} - ${String(r.nome_pacote || '').trim()}` : '', ativo: r.ativo === 'N' ? 'Inativo' : 'Ativo' }),
	descricao: (r) => (r.nome_pacote ? `${r.descricao} (${String(r.nome_pacote).trim()})` : r.descricao),
};
