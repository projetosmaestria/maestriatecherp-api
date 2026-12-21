const filiais = require('../../../utils/filiais_usuario');

/*
 * Pedagogia > Cursos > Cursos (tabela curso do banco da Pedagogia e as listas curso_pacote, curso_disciplina,
 * curso_desconto e curso_empresa). Regras do desktop (u_cadastrocurso.pas, u_dm_curso.pas):
 *   - descrição e sigla obrigatórias; a sigla não se repete (UNQ_CURSO_SIGLA; aqui sem diferenciar maiúsculas);
 *     categoria obrigatória (status marcado "Curso" em Status: cad_status.mostrar_curso = 'True'; curso antigo sem
 *     categoria pode ser alterado sem escolher); idade mínima e aulas para matrícula inteiras;
 *   - formato MODULAR (por pacotes) ou REGULAR (só disciplinas): no regular a avaliação é sempre POR DISCIPLINA e o
 *     curso não tem pacotes (as disciplinas ficam com pacote e sub-pacote 0 "INDEFINIDO");
 *   - modular: ao menos um pacote; o par pacote + sub-pacote não repete; um pacote entra inteiro (sub-pacote 0) ou por
 *     sub-pacotes, nunca dos dois jeitos; cada pacote (ou sub-pacote) precisa de ao menos uma disciplina, e a
 *     disciplina fica num pacote/sub-pacote do curso;
 *   - ao menos uma disciplina; a disciplina não repete no curso; média de 0 a 10 e frequência de 0 a 100%; a
 *     prioridade é a ordem da lista;
 *   - condições de parcelamento (tipo_condicao_parcela_orcamento do principal) sem repetir o tipo, com o desconto de
 *     pontualidade em VALOR ou PERCENTUAL maior que zero e a carência em dias; a web aceita uma só "condição padrão";
 *   - empresas que podem usar o curso (curso_empresa; a situação de quem já estava é mantida, a nova entra 'False'
 *     como no desktop); requisitos e situação como no desktop ('True'/'False' e ATIVO S/N); relatório padrão do
 *     cadastro de relatórios (banco público).
 * Em uso (não exclui): turmas, avaliações, orçamentos/contratos e leads/oportunidades do CRM; as listas do curso saem
 * junto (chaves com ON DELETE CASCADE; curso_condicao, sem chave, é apagada aqui).
 */

const T = 'c';
const ATIVO = `IF(${T}.ATIVO = 'N', 'N', 'S')`;
const verdadeiro = (coluna) => `IF(${T}.${coluna} = 'True', 'S', 'N')`;
const data = (coluna) => `NULLIF(${T}.${coluna}, '0000-00-00')`;
const textoBool = (v) => (v === 'S' ? 'True' : 'False');

const FORMATOS = { MODULAR: 'Modular (por pacotes)', REGULAR: 'Regular' };
const AVALIACOES = { 'POR PACOTE': 'Por pacote', 'POR DISCIPLINA': 'Por disciplina' };
const TIPOS_DESCONTO = { VALOR: 'Valor (R$)', PERCENTUAL: 'Percentual (%)' };

const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');
const bancoPub = () => require('../../../utils/banco_empresa').banco('publico');

// Campo do filtro avançado ligado a uma lista do curso (pacote, sub-pacote, disciplina): "é um destes" vale se algum
// dos escolhidos está na lista do curso; o 0 do desktop ("pacote inteiro") não conta como vínculo
const vinculo = (rotulo, tabela, coluna) => ({
	rotulo, grupo: 'Estrutura', tipo: 'lista',
	sql: `(SELECT GROUP_CONCAT(DISTINCT x.${coluna}) FROM ${banco()}.${tabela} x WHERE x.LIG_ID_CURSO = ${T}.ID_CURSO AND x.${coluna} <> 0)`,
	semValor: `NOT EXISTS (SELECT 1 FROM ${banco()}.${tabela} x WHERE x.LIG_ID_CURSO = ${T}.ID_CURSO AND x.${coluna} <> 0)`,
	emLista: (valores) => `EXISTS (SELECT 1 FROM ${banco()}.${tabela} x WHERE x.LIG_ID_CURSO = ${T}.ID_CURSO AND x.${coluna} IN (${valores}))`,
});

// Contagens (o banco vem da requisição: funções)
const PACOTES = (PED) => `(SELECT COUNT(*) FROM ${PED}.curso_pacote cp WHERE cp.LIG_ID_CURSO = ${T}.ID_CURSO)`;
const DISCIPLINAS = (PED) => `(SELECT COUNT(*) FROM ${PED}.curso_disciplina cd WHERE cd.LIG_ID_CURSO = ${T}.ID_CURSO)`;
const TURMAS = (PED) => `(SELECT COUNT(*) FROM ${PED}.turma t WHERE t.LIG_ID_CURSO = ${T}.ID_CURSO)`;
const EMPRESAS = (PED) => `(SELECT COUNT(*) FROM ${PED}.curso_empresa ce WHERE ce.LIG_ID_CURSO = ${T}.ID_CURSO)`;
const CONDICOES = (PED) => `(SELECT COUNT(*) FROM ${PED}.curso_desconto d WHERE d.CURSO_ID = ${T}.ID_CURSO)`;
// Carga horária em minutos: soma da duração das aulas das disciplinas do curso (como o "Carga horária" do desktop)
const CARGA = (PED) => `(SELECT COALESCE(ROUND(SUM(TIME_TO_SEC(a.DURACAO)) / 60), 0) FROM ${PED}.curso_disciplina cd
	JOIN ${PED}.aula a ON a.LIG_ID_DISCIPLINA = cd.LIG_ID_DISCIPLINA WHERE cd.LIG_ID_CURSO = ${T}.ID_CURSO)`;
const CATEGORIA = `IFNULL(st.DESCRICAO, '')`;

const usos = ({ PED, PRI }) => [
	{ nome: 'turma(s)', sql: `SELECT COUNT(*) qtd FROM ${PED}.turma WHERE LIG_ID_CURSO = :codigo` },
	{ nome: 'avaliação(ões) de turma', sql: `SELECT COUNT(*) qtd FROM ${PED}.avaliacoes WHERE LIG_ID_CURSO = :codigo` },
	{ nome: 'nota(s) de avaliação', sql: `SELECT COUNT(*) qtd FROM ${PED}.avaliacao_rel WHERE LIG_ID_CURSO = :codigo` },
	{ nome: 'orçamento(s) ou contrato(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.cad_orca WHERE LIG_ID_CURSO = :codigo` },
	{ nome: 'lead(s) do CRM', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_lead WHERE LIG_ID_CURSO = :codigo` },
	{ nome: 'oportunidade(s) do CRM', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_oportunidade WHERE LIG_ID_CURSO = :codigo` },
];

const numeroDe = (v) => {
	if (v === null || v === undefined || String(v).trim() === '') return null;
	const t = String(v).trim();
	const n = typeof v === 'number' ? v : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
};
const inteiroDe = (v) => parseInt(v, 10) || 0;

module.exports = {
	chave: 'cursos',
	tela: 'pedagogia_cursos',
	item: '1055',
	tabela: 'curso',
	pk: 'ID_CURSO',
	alias: T,
	nome: { singular: 'curso', plural: 'cursos', artigo: 'o' },
	datas: { cadastro: 'DATA_CADASTRO', alteracao: 'DATA_ALTERACAO' },
	semUso: 'desmarque-o e exclua os demais, ou inative o curso (ele continua nas turmas e contratos que já o usam)',
	FORMATOS, AVALIACOES, TIPOS_DESCONTO,

	joins: ({ PUB }) => `LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = ${T}.LIG_ID_CATEGORIA AND ${T}.LIG_ID_CATEGORIA <> 0`,
	select: ({ PED }) => `${T}.ID_CURSO codigo, ${T}.DESCRICAO descricao, ${T}.SIGLA sigla, ${T}.LIG_ID_CATEGORIA categoria, ${CATEGORIA} nome_categoria,
		${T}.IDADE_MINIMA idade_minima, ${T}.AULA_MATRICULA aulas_matricula, ${T}.FORMATO formato, ${T}.TIPO_AVALIACAO tipo_avaliacao,
		${verdadeiro('REQ_FUNDAMENTAL')} req_fundamental, ${verdadeiro('REQ_ENSINOMEDIO')} req_ensinomedio, ${verdadeiro('REQ_INFORMATICA')} req_informatica,
		IFNULL(${T}.LIG_ID_RELATORIO, 0) relatorio, ${T}.OBS obs, ${ATIVO} ativo, ${T}.id_saxweb id_saxweb,
		${data('DATA_CADASTRO')} data_cadastro, ${data('DATA_ALTERACAO')} data_alteracao,
		${PACOTES(PED)} qtd_pacotes, ${DISCIPLINAS(PED)} qtd_disciplinas, ${TURMAS(PED)} qtd_turmas, ${CARGA(PED)} carga_minutos`,
	busca: { textos: [`${T}.DESCRICAO`, `${T}.SIGLA`], codigos: [`${T}.ID_CURSO`] },
	filtros: {
		ativo: (v) => (v === 'S' ? [`${T}.ATIVO <> 'N'`] : v === 'N' ? [`${T}.ATIVO = 'N'`] : null),
		formato: (v) => (FORMATOS[v] ? [`${T}.FORMATO = :filtro_formato`, { filtro_formato: v }] : null),
		categoria: (v) => (/^\d+$/.test(v) ? [`${T}.LIG_ID_CATEGORIA = :filtro_categoria`, { filtro_categoria: Number(v) }] : null),
	},
	ordenacoes: {
		codigo: `${T}.ID_CURSO`, descricao: `${T}.DESCRICAO`, sigla: `${T}.SIGLA`, nome_categoria: 'nome_categoria', formato: `${T}.FORMATO`,
		tipo_avaliacao: `${T}.TIPO_AVALIACAO`, idade_minima: `${T}.IDADE_MINIMA`, aulas_matricula: `${T}.AULA_MATRICULA`, ativo: 'ativo',
		qtd_pacotes: 'qtd_pacotes', qtd_disciplinas: 'qtd_disciplinas', qtd_turmas: 'qtd_turmas', carga_minutos: 'carga_minutos',
		data_cadastro: `${T}.DATA_CADASTRO`, data_alteracao: `${T}.DATA_ALTERACAO`,
	},
	ordemPadrao: 'descricao',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.ID_CURSO` },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: `${T}.DESCRICAO` },
		sigla: { rotulo: 'Sigla', grupo: 'Identificação', tipo: 'texto', sql: `${T}.SIGLA` },
		categoria: { rotulo: 'Categoria', grupo: 'Identificação', tipo: 'lista', sql: `${T}.LIG_ID_CATEGORIA`, semValor: `${T}.LIG_ID_CATEGORIA = 0` },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ATIVO },
		formato: { rotulo: 'Formato', grupo: 'Estrutura', tipo: 'lista', valorTexto: true, sql: `${T}.FORMATO`, opcoes: Object.entries(FORMATOS).map(([valor, texto]) => ({ valor, texto })) },
		tipo_avaliacao: { rotulo: 'Tipo de avaliação', grupo: 'Estrutura', tipo: 'lista', valorTexto: true, sql: `${T}.TIPO_AVALIACAO`, opcoes: Object.entries(AVALIACOES).map(([valor, texto]) => ({ valor, texto })) },
		idade_minima: { rotulo: 'Idade mínima', grupo: 'Requisitos', tipo: 'numero', sql: `${T}.IDADE_MINIMA` },
		aulas_matricula: { rotulo: 'Nº de aulas para matrícula', grupo: 'Requisitos', tipo: 'numero', sql: `${T}.AULA_MATRICULA`, ajuda: 'Quantas aulas o aluno pode ter perdido e ainda se matricular na turma.' },
		req_fundamental: { rotulo: 'Exige ensino fundamental', grupo: 'Requisitos', tipo: 'sn', sql: verdadeiro('REQ_FUNDAMENTAL') },
		req_ensinomedio: { rotulo: 'Exige ensino médio', grupo: 'Requisitos', tipo: 'sn', sql: verdadeiro('REQ_ENSINOMEDIO') },
		req_informatica: { rotulo: 'Exige informática básica', grupo: 'Requisitos', tipo: 'sn', sql: verdadeiro('REQ_INFORMATICA') },
		get qtd_pacotes() { return { rotulo: 'Pacotes do curso', grupo: 'Estrutura', tipo: 'numero', sql: PACOTES(banco()) }; },
		get qtd_disciplinas() { return { rotulo: 'Disciplinas do curso', grupo: 'Estrutura', tipo: 'numero', sql: DISCIPLINAS(banco()) }; },
		get carga_minutos() { return { rotulo: 'Carga horária (minutos)', grupo: 'Estrutura', tipo: 'numero', sql: CARGA(banco()), ajuda: 'Soma da duração das aulas das disciplinas do curso, em minutos (60 = 1 hora).' }; },
		get qtd_turmas() { return { rotulo: 'Turmas do curso', grupo: 'Uso', tipo: 'numero', sql: TURMAS(banco()) }; },
		get qtd_empresas() { return { rotulo: 'Empresas que usam o curso', grupo: 'Uso', tipo: 'numero', sql: EMPRESAS(banco()) }; },
		get qtd_condicoes() { return { rotulo: 'Condições de parcelamento', grupo: 'Uso', tipo: 'numero', sql: CONDICOES(banco()) }; },
		get pacote() { return vinculo('Pacote do curso', 'curso_pacote', 'LIG_ID_PACOTE'); },
		get sub_pacote() { return vinculo('Sub-pacote do curso', 'curso_pacote', 'LIG_ID_PACOTESUB'); },
		get disciplina() { return vinculo('Disciplina do curso', 'curso_disciplina', 'LIG_ID_DISCIPLINA'); },
		get empresa() {
			return {
				rotulo: 'Empresa que usa o curso', grupo: 'Uso', tipo: 'lista',
				sql: `(SELECT GROUP_CONCAT(ce.LIG_ID_EMPRESA) FROM ${banco()}.curso_empresa ce WHERE ce.LIG_ID_CURSO = ${T}.ID_CURSO)`,
				semValor: `NOT EXISTS (SELECT 1 FROM ${banco()}.curso_empresa ce WHERE ce.LIG_ID_CURSO = ${T}.ID_CURSO)`,
				// "é um destes": vale se alguma das empresas escolhidas está entre as do curso
				emLista: (valores) => `EXISTS (SELECT 1 FROM ${banco()}.curso_empresa ce WHERE ce.LIG_ID_CURSO = ${T}.ID_CURSO AND ce.LIG_ID_EMPRESA IN (${valores}))`,
			};
		},
		relatorio: { rotulo: 'Relatório padrão', grupo: 'Outros', tipo: 'lista', sql: `IFNULL(${T}.LIG_ID_RELATORIO, 0)`, semValor: `IFNULL(${T}.LIG_ID_RELATORIO, 0) = 0` },
		obs: { rotulo: 'Observação', grupo: 'Outros', tipo: 'texto', sql: `${T}.OBS` },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: data('DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Data de alteração', grupo: 'Datas', tipo: 'data', sql: data('DATA_ALTERACAO') },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Curso', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		sigla: { rotulo: 'Sigla', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'sigla', ordem: 'sigla' },
		nome_categoria: { rotulo: 'Categoria', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'nome_categoria', ordem: 'nome_categoria' },
		formato: { rotulo: 'Formato', grupo: 'Estrutura', tipo: 'formato', padrao: true, dado: 'formato', ordem: 'formato' },
		tipo_avaliacao: { rotulo: 'Avaliação', grupo: 'Estrutura', tipo: 'avaliacao', dado: 'tipo_avaliacao', ordem: 'tipo_avaliacao' },
		qtd_pacotes: { rotulo: 'Pacotes', grupo: 'Estrutura', tipo: 'numero', padrao: true, dado: 'qtd_pacotes', ordem: 'qtd_pacotes' },
		qtd_disciplinas: { rotulo: 'Disciplinas', grupo: 'Estrutura', tipo: 'numero', padrao: true, dado: 'qtd_disciplinas', ordem: 'qtd_disciplinas' },
		carga_minutos: { rotulo: 'Carga horária', grupo: 'Estrutura', tipo: 'horas', padrao: true, dado: 'carga_minutos', ordem: 'carga_minutos' },
		qtd_turmas: { rotulo: 'Turmas', grupo: 'Uso', tipo: 'numero', dado: 'qtd_turmas', ordem: 'qtd_turmas' },
		idade_minima: { rotulo: 'Idade mín.', grupo: 'Requisitos', tipo: 'numero', dado: 'idade_minima', ordem: 'idade_minima' },
		aulas_matricula: { rotulo: 'Aulas p/ matrícula', grupo: 'Requisitos', tipo: 'numero', dado: 'aulas_matricula', ordem: 'aulas_matricula' },
		req_fundamental: { rotulo: 'Req. fundamental', grupo: 'Requisitos', tipo: 'sn', dado: 'req_fundamental' },
		req_ensinomedio: { rotulo: 'Req. ensino médio', grupo: 'Requisitos', tipo: 'sn', dado: 'req_ensinomedio' },
		req_informatica: { rotulo: 'Req. informática', grupo: 'Requisitos', tipo: 'sn', dado: 'req_informatica' },
		get qtd_empresas() { return { rotulo: 'Empresas', grupo: 'Uso', tipo: 'numero', sql: EMPRESAS(banco()) }; },
		get qtd_condicoes() { return { rotulo: 'Condições', grupo: 'Uso', tipo: 'numero', sql: CONDICOES(banco()) }; },
		get nome_relatorio() { return { rotulo: 'Relatório padrão', grupo: 'Outros', tipo: 'texto', sql: `(SELECT r.DESCRICAO FROM ${bancoPub()}.relatorio r WHERE r.ID_RELATORIO = ${T}.LIG_ID_RELATORIO)` }; },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	}),
	atalhos: [
		{ nome: 'Cursos modulares', definicao: { op: 'E', itens: [{ campo: 'formato', operador: 'em', valor: ['MODULAR'] }] } },
		{ nome: 'Sem turmas', definicao: { op: 'E', itens: [{ campo: 'qtd_turmas', operador: 'igual', valor: 0 }] } },
		{ nome: 'Sem categoria', definicao: { op: 'E', itens: [{ campo: 'categoria', operador: 'vazio' }] } },
		{ nome: 'Sem empresa liberada', definicao: { op: 'E', itens: [{ campo: 'empresa', operador: 'vazio' }] } },
	],

	/** Listas do formulário: categorias, relatórios, empresas liberadas, tipos de condição, pacotes e sub-pacotes. */
	async opcoes({ consultar, PED, PRI, PUB }, req) {
		const [categorias, relatorios, empresas, condicoes, pacotes, subpacotes] = await Promise.all([
			consultar(`SELECT CODIGO valor, DESCRICAO texto, IF(SITUACAO = 'False', 'N', 'S') ativo FROM ${PUB}.cad_status
				WHERE mostrar_curso = 'True' AND CODIGO <> 0 ORDER BY DESCRICAO`),
			consultar(`SELECT ID_RELATORIO valor, DESCRICAO texto FROM ${PUB}.relatorio ORDER BY DESCRICAO`).catch(() => []),
			filiais.condicao(req, 'e.FILIAL').then((cond) => consultar(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', COALESCE(NULLIF(TRIM(e.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL)) texto
				FROM ${PRI}.empresas e WHERE 1 = 1 ${cond} ORDER BY e.FILIAL`)),
			consultar(`SELECT ID valor, DESCRICAO texto, TIPOVALORDESCONTOPONTUALIDADE tipo_desconto, VALOR_DESCONTO_PONTUALIDADE valor_desconto,
				CARENCIA_DESCONTO_PONTUALIDADE carencia, IF(ATIVO = 0, 'N', 'S') ativo FROM ${PRI}.tipo_condicao_parcela_orcamento ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT ID_PACOTE valor, DESCRICAO texto, IF(SITUACAO = 'False', 'N', 'S') ativo FROM ${PED}.pacote WHERE ID_PACOTE <> 0 ORDER BY DESCRICAO`),
			consultar(`SELECT ID_PACOTE_SUB valor, LIG_ID_PACOTE pacote, DESCRICAO texto, IF(SITUACAO = 'False', 'N', 'S') ativo FROM ${PED}.pacote_sub
				WHERE ID_PACOTE_SUB <> 0 ORDER BY DESCRICAO`),
		]);
		return { categorias, relatorios, empresas, condicoes, pacotes, subpacotes, formatos: FORMATOS, avaliacoes: AVALIACOES, tipos_desconto: TIPOS_DESCONTO };
	},
	async opcoesFiltro({ consultar, PED, PRI, PUB }, req) {
		const [categorias, relatorios, empresas, pacotes, subpacotes, disciplinas] = await Promise.all([
			consultar(`SELECT CODIGO valor, DESCRICAO texto FROM ${PUB}.cad_status WHERE mostrar_curso = 'True' AND CODIGO <> 0 ORDER BY DESCRICAO`),
			consultar(`SELECT ID_RELATORIO valor, DESCRICAO texto FROM ${PUB}.relatorio ORDER BY DESCRICAO`).catch(() => []),
			filiais.condicao(req, 'e.FILIAL').then((cond) => consultar(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', COALESCE(NULLIF(TRIM(e.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL)) texto FROM ${PRI}.empresas e WHERE 1 = 1 ${cond} ORDER BY e.FILIAL`)),
			consultar(`SELECT ID_PACOTE valor, DESCRICAO texto FROM ${PED}.pacote WHERE ID_PACOTE <> 0 ORDER BY DESCRICAO`),
			consultar(`SELECT s.ID_PACOTE_SUB valor, CONCAT(p.DESCRICAO, ' > ', s.DESCRICAO) texto FROM ${PED}.pacote_sub s JOIN ${PED}.pacote p ON p.ID_PACOTE = s.LIG_ID_PACOTE
				WHERE s.ID_PACOTE_SUB <> 0 ORDER BY p.DESCRICAO, s.DESCRICAO`),
			consultar(`SELECT ID_DISCIPLINA valor, CONCAT(DESCRICAO, IF(SIGLA <> '', CONCAT(' (', SIGLA, ')'), '')) texto FROM ${PED}.disciplina ORDER BY DESCRICAO LIMIT 2000`),
		]);
		const lista = (l) => l.map((x) => ({ valor: String(x.valor), texto: x.texto }));
		return {
			categoria: lista(categorias), relatorio: lista(relatorios), empresa: lista(empresas),
			pacote: lista(pacotes), sub_pacote: lista(subpacotes), disciplina: lista(disciplinas),
		};
	},

	/** Listas do curso para o formulário, a visualização e a prévia. */
	async detalhar(r, { consultar, PED, PRI, PUB }) {
		const codigo = r.codigo;
		const [pacotes, disciplinas, condicoes, empresas, relatorio] = await Promise.all([
			consultar(`SELECT cp.LIG_ID_PACOTE pacote, cp.LIG_ID_PACOTESUB sub_pacote, IFNULL(p.DESCRICAO, '') nome_pacote,
				IF(cp.LIG_ID_PACOTESUB = 0, '', IFNULL(s.DESCRICAO, '')) nome_sub_pacote
				FROM ${PED}.curso_pacote cp
				LEFT JOIN ${PED}.pacote p ON p.ID_PACOTE = cp.LIG_ID_PACOTE
				LEFT JOIN ${PED}.pacote_sub s ON s.ID_PACOTE_SUB = cp.LIG_ID_PACOTESUB
				WHERE cp.LIG_ID_CURSO = :codigo ORDER BY p.DESCRICAO, s.DESCRICAO`, { codigo }),
			consultar(`SELECT cd.LIG_ID_DISCIPLINA disciplina, IFNULL(d.DESCRICAO, '') nome_disciplina, IFNULL(d.SIGLA, '') sigla_disciplina,
				cd.LIG_ID_PACOTE pacote, cd.LIG_ID_PACOTESUB sub_pacote,
				IF(cd.LIG_ID_PACOTE = 0, '', IFNULL(p.DESCRICAO, '')) nome_pacote, IF(cd.LIG_ID_PACOTESUB = 0, '', IFNULL(s.DESCRICAO, '')) nome_sub_pacote,
				cd.PRIORIDADE prioridade, cd.MEDIA media, cd.PERC_FREQUENCIA frequencia,
				(SELECT COUNT(*) FROM ${PED}.aula a WHERE a.LIG_ID_DISCIPLINA = cd.LIG_ID_DISCIPLINA) qtd_aulas,
				(SELECT COALESCE(ROUND(SUM(TIME_TO_SEC(a.DURACAO)) / 60), 0) FROM ${PED}.aula a WHERE a.LIG_ID_DISCIPLINA = cd.LIG_ID_DISCIPLINA) carga_minutos
				FROM ${PED}.curso_disciplina cd
				LEFT JOIN ${PED}.disciplina d ON d.ID_DISCIPLINA = cd.LIG_ID_DISCIPLINA
				LEFT JOIN ${PED}.pacote p ON p.ID_PACOTE = cd.LIG_ID_PACOTE
				LEFT JOIN ${PED}.pacote_sub s ON s.ID_PACOTE_SUB = cd.LIG_ID_PACOTESUB
				WHERE cd.LIG_ID_CURSO = :codigo ORDER BY cd.PRIORIDADE, cd.ID_CONTROLE`, { codigo }),
			consultar(`SELECT d.TIPO_CONDICAO_PARCELA_ID tipo_condicao, IFNULL(t.DESCRICAO, '') nome_condicao, d.TIPOVALORDESCONTOPONTUALIDADE tipo_desconto,
				d.VALOR_DESCONTO_PONTUALIDADE valor, d.CARENCIA_DESCONTO_PONTUALIDADE carencia, IF(d.CONDICAO_PADRAO = 'True', 'S', 'N') padrao
				FROM ${PED}.curso_desconto d LEFT JOIN ${PRI}.tipo_condicao_parcela_orcamento t ON t.ID = d.TIPO_CONDICAO_PARCELA_ID
				WHERE d.CURSO_ID = :codigo ORDER BY t.DESCRICAO`, { codigo }),
			consultar(`SELECT ce.LIG_ID_EMPRESA empresa, CONCAT(ce.LIG_ID_EMPRESA, ' - ', IFNULL(COALESCE(NULLIF(TRIM(e.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL), '')) nome_empresa, ce.SITUACAO situacao
				FROM ${PED}.curso_empresa ce LEFT JOIN ${PRI}.empresas e ON e.FILIAL = ce.LIG_ID_EMPRESA
				WHERE ce.LIG_ID_CURSO = :codigo ORDER BY ce.LIG_ID_EMPRESA`, { codigo }),
			Number(r.relatorio) ? consultar(`SELECT DESCRICAO d FROM ${PUB}.relatorio WHERE ID_RELATORIO = :id`, { id: r.relatorio }).catch(() => []) : [],
		]);
		Object.assign(r, { pacotes, disciplinas, condicoes, empresas, nome_relatorio: relatorio[0] ? relatorio[0].d : '' });
	},

	/** Prévia da listagem: dados mais usados e as turmas mais recentes. */
	async resumo(r, { consultar, PED }) {
		const turmas = await consultar(`SELECT ID_TURMA codigo, DESCRICAO descricao, CAPACIDADE_ALUNO capacidade,
			NULLIF(DATA_INICIO, '0000-00-00') inicio, NULLIF(DATA_TERMINO, '0000-00-00') termino
			FROM ${PED}.turma WHERE LIG_ID_CURSO = :codigo ORDER BY DATA_INICIO DESC, ID_TURMA DESC LIMIT 5`, { codigo: r.codigo }).catch(() => []);
		return { ...r, turmas };
	},

	async montar(body, { v, consultar, PED, PRI, PUB, atual, req }) {
		const dados = {
			DESCRICAO: v.texto('descricao', 'a descrição do curso', { max: 100, obrigatorio: true }),
			SIGLA: v.texto('sigla', 'a sigla', { max: 5, obrigatorio: true }),
			IDADE_MINIMA: v.inteiro('idade_minima', 'a idade mínima', { max: 150, obrigatorio: true }),
			AULA_MATRICULA: v.inteiro('aulas_matricula', 'o número de aulas para matrícula', { max: 9999 }),
			FORMATO: v.opcao('formato', 'o formato do curso (modular ou regular)', FORMATOS),
			REQ_FUNDAMENTAL: textoBool(v.sn('req_fundamental')),
			REQ_ENSINOMEDIO: textoBool(v.sn('req_ensinomedio')),
			REQ_INFORMATICA: textoBool(v.sn('req_informatica')),
			ATIVO: v.sn('ativo', 'S'),
			OBS: v.bruto('obs').slice(0, 65000),
		};
		// Regular: avaliação sempre por disciplina (o desktop trava a opção)
		dados.TIPO_AVALIACAO = dados.FORMATO === 'REGULAR' ? 'POR DISCIPLINA' : v.opcao('tipo_avaliacao', 'o tipo de avaliação (por pacote ou por disciplina)', AVALIACOES);

		// Categoria: status marcado como "Curso"; curso antigo sem categoria pode continuar sem
		const categoria = inteiroDe(v.bruto('categoria'));
		if (!categoria) {
			if (!(atual && !Number(atual.categoria))) v.problema('Escolha a categoria');
		} else {
			const [st] = await consultar(`SELECT mostrar_curso m FROM ${PUB}.cad_status WHERE CODIGO = :codigo`, { codigo: categoria });
			if (!st) v.problema(`Categoria: código ${categoria} não encontrado`);
			else if (st.m !== 'True' && !(atual && Number(atual.categoria) === categoria)) v.problema('A categoria escolhida não é um status de curso (marque "Curso" no cadastro de Status)');
		}
		dados.LIG_ID_CATEGORIA = categoria;

		const relatorio = inteiroDe(v.bruto('relatorio'));
		if (relatorio) {
			const [rel] = await consultar(`SELECT ID_RELATORIO FROM ${PUB}.relatorio WHERE ID_RELATORIO = :id`, { id: relatorio }).catch(() => []);
			if (!rel) v.problema(`Relatório padrão: código ${relatorio} não encontrado`);
		}
		dados.LIG_ID_RELATORIO = relatorio || null;

		const modular = dados.FORMATO === 'MODULAR';
		const listas = { pacotes: [], disciplinas: [], condicoes: [], empresas: [] };

		// ---- pacotes (só no modular) ----
		if (modular) {
			const pares = new Set();
			const inteiro = new Set(); // pacotes que entraram sem sub-pacote
			const comSub = new Set(); // pacotes que entraram por sub-pacote
			const pedidos = v.lista('pacotes').map((p) => ({ pacote: inteiroDe(p && p.pacote), sub_pacote: inteiroDe(p && p.sub_pacote) }));
			if (!pedidos.length) v.problema('Inclua ao menos um pacote (curso modular)');
			const codPacotes = [...new Set(pedidos.map((p) => p.pacote).filter(Boolean))];
			const codSubs = [...new Set(pedidos.map((p) => p.sub_pacote).filter(Boolean))];
			const existentes = codPacotes.length ? await consultar(`SELECT ID_PACOTE id, DESCRICAO d FROM ${PED}.pacote WHERE ID_PACOTE IN (:lista)`, { lista: codPacotes }) : [];
			const subs = codSubs.length ? await consultar(`SELECT ID_PACOTE_SUB id, LIG_ID_PACOTE pacote, DESCRICAO d FROM ${PED}.pacote_sub WHERE ID_PACOTE_SUB IN (:lista)`, { lista: codSubs }) : [];
			const nomePacote = (id) => (existentes.find((p) => Number(p.id) === id) || {}).d || `código ${id}`;
			for (const p of pedidos) {
				if (!p.pacote) { v.problema('Pacote sem código na lista de pacotes'); continue; }
				if (!existentes.some((x) => Number(x.id) === p.pacote)) { v.problema(`Pacote: código ${p.pacote} não encontrado`); continue; }
				if (p.sub_pacote) {
					const sub = subs.find((x) => Number(x.id) === p.sub_pacote);
					if (!sub) { v.problema(`Sub-pacote: código ${p.sub_pacote} não encontrado`); continue; }
					if (Number(sub.pacote) !== p.pacote) { v.problema(`O sub-pacote ${sub.d} não pertence ao pacote ${nomePacote(p.pacote)}`); continue; }
				}
				const chave = `${p.pacote}-${p.sub_pacote}`;
				if (pares.has(chave)) { v.problema(`${p.sub_pacote ? 'Sub-pacote' : 'Pacote'} repetido na lista: ${nomePacote(p.pacote)}`); continue; }
				pares.add(chave);
				(p.sub_pacote ? comSub : inteiro).add(p.pacote);
				listas.pacotes.push(p);
			}
			for (const id of inteiro) if (comSub.has(id)) v.problema(`O pacote ${nomePacote(id)} entrou inteiro e também por sub-pacote: use um jeito só`);
		}

		// ---- disciplinas ----
		const pedidasDisc = v.lista('disciplinas');
		if (!pedidasDisc.length) v.problema('Inclua ao menos uma disciplina');
		const codDisc = [...new Set(pedidasDisc.map((d) => inteiroDe(d && d.disciplina)).filter(Boolean))];
		const discExistentes = codDisc.length ? await consultar(`SELECT ID_DISCIPLINA id, DESCRICAO d FROM ${PED}.disciplina WHERE ID_DISCIPLINA IN (:lista)`, { lista: codDisc }) : [];
		const nomeDisc = (id) => (discExistentes.find((x) => Number(x.id) === id) || {}).d || `código ${id}`;
		const vistas = new Set();
		pedidasDisc.forEach((d, i) => {
			const disciplina = inteiroDe(d && d.disciplina);
			if (!disciplina) { v.problema(`Disciplina sem código na linha ${i + 1} da lista de disciplinas`); return; }
			if (!discExistentes.some((x) => Number(x.id) === disciplina)) { v.problema(`Disciplina: código ${disciplina} não encontrado`); return; }
			if (vistas.has(disciplina)) { v.problema(`Disciplina repetida na lista: ${nomeDisc(disciplina)}`); return; }
			vistas.add(disciplina);
			const media = numeroDe(d.media);
			const frequencia = numeroDe(d.frequencia);
			if (media === null || Number.isNaN(media) || media < 0 || media > 10) v.problema(`Média da disciplina ${nomeDisc(disciplina)}: informe um valor de 0 a 10`);
			if (frequencia === null || Number.isNaN(frequencia) || frequencia < 0 || frequencia > 100) v.problema(`Frequência da disciplina ${nomeDisc(disciplina)}: informe um percentual de 0 a 100`);
			let pacote = 0;
			let sub = 0;
			if (modular) {
				pacote = inteiroDe(d.pacote);
				sub = inteiroDe(d.sub_pacote);
				if (!listas.pacotes.some((p) => p.pacote === pacote && p.sub_pacote === sub)) {
					v.problema(`Escolha, para a disciplina ${nomeDisc(disciplina)}, um pacote${sub ? ' e sub-pacote' : ''} da lista de pacotes do curso`);
				}
			}
			listas.disciplinas.push({ disciplina, pacote, sub_pacote: sub, prioridade: listas.disciplinas.length + 1, media: Number(media) || 0, frequencia: Number(frequencia) || 0 });
		});
		// Cada pacote (ou sub-pacote) do curso precisa de uma disciplina (VerificarDisciplinaPacote)
		if (modular) {
			for (const p of listas.pacotes) {
				if (!listas.disciplinas.some((d) => d.pacote === p.pacote && d.sub_pacote === p.sub_pacote)) {
					const [nome] = await consultar(p.sub_pacote
						? `SELECT DESCRICAO d FROM ${PED}.pacote_sub WHERE ID_PACOTE_SUB = :id`
						: `SELECT DESCRICAO d FROM ${PED}.pacote WHERE ID_PACOTE = :id`, { id: p.sub_pacote || p.pacote });
					v.problema(`Inclua ao menos uma disciplina no ${p.sub_pacote ? 'sub-pacote' : 'pacote'} ${nome ? nome.d : ''}`.trim());
				}
			}
		}

		// ---- condições de parcelamento (desconto de pontualidade) ----
		const pedidasCond = v.lista('condicoes');
		const codCond = [...new Set(pedidasCond.map((c) => inteiroDe(c && c.tipo_condicao)).filter(Boolean))];
		const condExistentes = codCond.length ? await consultar(`SELECT ID id, DESCRICAO d FROM ${PRI}.tipo_condicao_parcela_orcamento WHERE ID IN (:lista)`, { lista: codCond }) : [];
		const tiposVistos = new Set();
		let padroes = 0;
		for (const c of pedidasCond) {
			const tipo = inteiroDe(c && c.tipo_condicao);
			const nome = (condExistentes.find((x) => Number(x.id) === tipo) || {}).d;
			if (!tipo) { v.problema('Escolha o tipo de condição de parcelamento'); continue; }
			if (!nome) { v.problema(`Tipo de condição: código ${tipo} não encontrado`); continue; }
			if (tiposVistos.has(tipo)) { v.problema(`Tipo de condição repetido: ${nome}`); continue; }
			tiposVistos.add(tipo);
			const tipoDesconto = TIPOS_DESCONTO[String(c.tipo_desconto || '').toUpperCase()] ? String(c.tipo_desconto).toUpperCase() : 'VALOR';
			const valor = numeroDe(c.valor);
			if (valor === null || Number.isNaN(valor) || valor <= 0) v.problema(`Desconto da condição ${nome}: informe um valor maior que zero`);
			else if (tipoDesconto === 'PERCENTUAL' && valor > 100) v.problema(`Desconto da condição ${nome}: o percentual vai até 100`);
			else if (valor > 99999999.99) v.problema(`Desconto da condição ${nome}: valor muito alto`);
			const carencia = numeroDe(c.carencia);
			if (carencia !== null && (Number.isNaN(carencia) || !Number.isInteger(carencia) || carencia < 0 || carencia > 999)) v.problema(`Carência da condição ${nome}: informe os dias, de 0 a 999`);
			const padrao = c.padrao === 'S' ? 'S' : 'N';
			if (padrao === 'S') padroes++;
			listas.condicoes.push({ tipo_condicao: tipo, tipo_desconto: tipoDesconto, valor: Number(valor) || 0, carencia: Number(carencia) || 0, padrao });
		}
		if (padroes > 1) v.problema('Marque só uma condição de parcelamento como padrão');

		// ---- empresas que usam o curso (só as liberadas ao usuário; as outras que o curso já tinha ficam como estão) ----
		const liberadas = await filiais.permitidas(req);
		const pode = (id) => liberadas === null || liberadas.includes(id);
		const pedidasEmp = [...new Set(v.lista('empresas').map((e) => inteiroDe(e && typeof e === 'object' ? e.empresa : e)).filter(Boolean))];
		if (pedidasEmp.length) {
			const empresas = await consultar(`SELECT FILIAL id FROM ${PRI}.empresas WHERE FILIAL IN (:lista)`, { lista: pedidasEmp });
			for (const id of pedidasEmp) {
				if (!empresas.some((e) => Number(e.id) === id)) v.problema(`Empresa: código ${id} não encontrado`);
				else if (!pode(id)) v.problema(`Empresa ${id}: não está liberada para você (Colaboradores > Liberação de filial)`);
			}
		}
		const ocultas = ((atual && atual.empresas) || []).map((e) => Number(e.empresa)).filter((id) => !pode(id));
		listas.empresas = [...new Set([...pedidasEmp, ...ocultas])];

		// Registro 0 "INDEFINIDO" (pacote e sub-pacote sem vínculo): o banco exige que exista
		const precisaZero = listas.disciplinas.some((d) => !d.pacote || !d.sub_pacote) || listas.pacotes.some((p) => !p.sub_pacote);
		if (precisaZero && !v.problemas.length) {
			const [z] = await consultar(`SELECT (SELECT COUNT(*) FROM ${PED}.pacote WHERE ID_PACOTE = 0) p, (SELECT COUNT(*) FROM ${PED}.pacote_sub WHERE ID_PACOTE_SUB = 0) s`);
			if (!Number(z.p) || !Number(z.s)) v.problema('O banco desta empresa não tem o pacote e o sub-pacote "INDEFINIDO" (código 0) que o curso precisa. Peça ao suporte para rodar a atualização do banco da Pedagogia');
		}
		return { dados, listas };
	},
	unico: [{ colunas: ['SIGLA'], mensagem: 'A sigla informada já é usada em outro curso' }],

	/** Regrava as listas do curso (empresas: mantém a situação de quem já estava). */
	async gravarListas(codigo, listas, { executar, consultar, PED }) {
		const anteriores = await consultar(`SELECT LIG_ID_EMPRESA e, SITUACAO s FROM ${PED}.curso_empresa WHERE LIG_ID_CURSO = :codigo`, { codigo });
		const situacao = Object.fromEntries(anteriores.map((a) => [Number(a.e), a.s]));
		for (const tabela of ['curso_pacote', 'curso_disciplina', 'curso_empresa']) await executar(`DELETE FROM ${PED}.${tabela} WHERE LIG_ID_CURSO = :codigo`, { codigo });
		await executar(`DELETE FROM ${PED}.curso_desconto WHERE CURSO_ID = :codigo`, { codigo });
		for (const p of listas.pacotes) {
			await executar(`INSERT INTO ${PED}.curso_pacote (LIG_ID_CURSO, LIG_ID_PACOTE, LIG_ID_PACOTESUB, DATA_CADASTRO) VALUES (:codigo, :pacote, :sub, CURDATE())`,
				{ codigo, pacote: p.pacote, sub: p.sub_pacote });
		}
		for (const d of listas.disciplinas) {
			await executar(`INSERT INTO ${PED}.curso_disciplina (LIG_ID_CURSO, LIG_ID_PACOTE, LIG_ID_PACOTESUB, LIG_ID_DISCIPLINA, PRIORIDADE, MEDIA, PERC_FREQUENCIA, DATA_CADASTRO)
				VALUES (:codigo, :pacote, :sub, :disciplina, :prioridade, :media, :frequencia, CURDATE())`,
			{ codigo, pacote: d.pacote, sub: d.sub_pacote, disciplina: d.disciplina, prioridade: d.prioridade, media: d.media, frequencia: d.frequencia });
		}
		for (const c of listas.condicoes) {
			await executar(`INSERT INTO ${PED}.curso_desconto (CURSO_ID, TIPO_CONDICAO_PARCELA_ID, TIPOVALORDESCONTOPONTUALIDADE, VALOR_DESCONTO_PONTUALIDADE, CARENCIA_DESCONTO_PONTUALIDADE, CONDICAO_PADRAO)
				VALUES (:codigo, :tipo, :tipo_desconto, :valor, :carencia, :padrao)`,
			{ codigo, tipo: c.tipo_condicao, tipo_desconto: c.tipo_desconto, valor: c.valor, carencia: c.carencia, padrao: c.padrao === 'S' ? 'True' : 'False' });
		}
		for (const e of listas.empresas) {
			await executar(`INSERT INTO ${PED}.curso_empresa (LIG_ID_EMPRESA, LIG_ID_CURSO, SITUACAO, DATA_CADASTRO) VALUES (:empresa, :codigo, :situacao, CURDATE())`,
				{ empresa: e, codigo, situacao: situacao[e] || 'False' });
		}
	},
	// curso_condicao não tem chave estrangeira (as demais listas saem pelo ON DELETE CASCADE)
	async excluirFilhos(lista, { executar, PED }) {
		await executar(`DELETE FROM ${PED}.curso_condicao WHERE LIG_ID_CURSO IN (:lista)`, { lista });
	},

	usos,
	rotulos: {
		descricao: 'Descrição', sigla: 'Sigla', categoria: 'Categoria', idade_minima: 'Idade mínima', aulas_matricula: 'Nº de aulas para matrícula',
		formato: 'Formato', tipo_avaliacao: 'Tipo de avaliação', req_fundamental: 'Exige ensino fundamental', req_ensinomedio: 'Exige ensino médio',
		req_informatica: 'Exige informática básica', relatorio: 'Relatório padrão', obs: 'Observação', ativo: 'Situação',
		pacotes: 'Pacotes', disciplinas: 'Disciplinas', condicoes: 'Condições de parcelamento', empresas: 'Empresas',
	},
	paraLog: (r) => {
		const sn = (x) => (x === 'S' ? 'Sim' : 'Não');
		const pacote = (p) => (p.nome_sub_pacote ? `${p.nome_pacote} / ${p.nome_sub_pacote}` : p.nome_pacote);
		return {
			descricao: r.descricao, sigla: r.sigla, categoria: Number(r.categoria) ? `${r.categoria} - ${String(r.nome_categoria || '').trim()}` : '',
			idade_minima: r.idade_minima, aulas_matricula: r.aulas_matricula, formato: FORMATOS[r.formato] || r.formato,
			tipo_avaliacao: AVALIACOES[r.tipo_avaliacao] || r.tipo_avaliacao, req_fundamental: sn(r.req_fundamental), req_ensinomedio: sn(r.req_ensinomedio),
			req_informatica: sn(r.req_informatica), relatorio: r.nome_relatorio || '', obs: r.obs || '', ativo: r.ativo === 'N' ? 'Inativo' : 'Ativo',
			pacotes: (r.pacotes || []).map(pacote).join('; '),
			disciplinas: (r.disciplinas || []).map((d) => `${d.prioridade}. ${d.nome_disciplina}${d.nome_pacote ? ` (${pacote(d)})` : ''} média ${Number(d.media)} freq. ${Number(d.frequencia)}%`).join('; '),
			condicoes: (r.condicoes || []).map((c) => `${c.nome_condicao}: ${c.tipo_desconto === 'PERCENTUAL' ? `${Number(c.valor).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` : `R$ ${Number(c.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}, carência ${c.carencia} dia(s)${c.padrao === 'S' ? ' (padrão)' : ''}`).join('; '),
			empresas: (r.empresas || []).map((e) => e.nome_empresa).join('; '),
		};
	},
	descricao: (r) => `${r.descricao}${r.sigla ? ` (${r.sigla})` : ''}`,
};
