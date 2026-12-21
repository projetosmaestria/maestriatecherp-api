/*
 * Pedagogia > Salas de Aula (tabela sala do banco da Pedagogia). Regras do desktop (u_cadastrosala.pas, u_dm_sala.pas,
 * u_consultasala.pas):
 *   - nome obrigatório (até 100) e empresa obrigatória (ValidaCampoLabel / "você não selecionou uma empresa");
 *   - situação gravada como texto 'True' (ativa) / 'False' (inativa); DATA_CADASTRO na inclusão e DATA_ALTERACAO na
 *     alteração; observações livres.
 * O nome não se repete na mesma empresa (índice único IX_SALA_NOME, sem diferenciar maiúsculas): a API confere antes e
 * responde 422 com a mensagem, em vez do erro do índice.
 * A sala pertence a uma empresa: o usuário só vê as salas das empresas liberadas para ele (Liberação de filial; restricao)
 * e só grava em empresa liberada.
 * Em uso (não exclui; chaves com RESTRICT): horários de turma, horários de atividade extra classe e reposições de aula.
 */

const filiais = require('../../../utils/filiais_usuario');

const T = 's';
const ATIVO = `IF(${T}.SITUACAO = 'False', 'N', 'S')`;
const data = (coluna) => `NULLIF(${T}.${coluna}, '0000-00-00')`;
const NOME_EMPRESA = (e) => `COALESCE(NULLIF(TRIM(${e}.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(${e}.NOME_FANTASIA), ''), ${e}.RAZAO_SOCIAL)`;

const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');

// Turma em andamento: sem término ou com término de hoje em diante (as encerradas não ocupam mais a sala)
const EM_ANDAMENTO = (t) => `(${t}.DATA_TERMINO IS NULL OR ${t}.DATA_TERMINO = '0000-00-00' OR ${t}.DATA_TERMINO >= CURDATE())`;
// Ordem dos dias como no desktop (u_dm_turma: DOMINGO = 1 ... SABADO = 7)
const ORDEM_DIA = (c) => `FIELD(UPPER(${c}), 'DOMINGO', 'SEGUNDA-FEIRA', 'TERCA-FEIRA', 'QUARTA-FEIRA', 'QUINTA-FEIRA', 'SEXTA-FEIRA', 'SABADO')`;

// Contagens (o banco vem da requisição: funções)
const TURMAS = (PED) => `(SELECT COUNT(DISTINCT h.LIG_ID_TURMA) FROM ${PED}.turma_horario h JOIN ${PED}.turma t ON t.ID_TURMA = h.LIG_ID_TURMA
	WHERE h.LIG_ID_SALA = ${T}.ID_SALA AND ${EM_ANDAMENTO('t')})`;
const HORARIOS = (PED) => `(SELECT COUNT(*) FROM ${PED}.turma_horario h JOIN ${PED}.turma t ON t.ID_TURMA = h.LIG_ID_TURMA
	WHERE h.LIG_ID_SALA = ${T}.ID_SALA AND ${EM_ANDAMENTO('t')})`;
const MINUTOS_SEMANA = (PED) => `(SELECT COALESCE(ROUND(SUM(GREATEST(TIME_TO_SEC(TIMEDIFF(h.HORA_FINAL, h.HORA_INICIAL)), 0)) / 60), 0)
	FROM ${PED}.turma_horario h JOIN ${PED}.turma t ON t.ID_TURMA = h.LIG_ID_TURMA WHERE h.LIG_ID_SALA = ${T}.ID_SALA AND ${EM_ANDAMENTO('t')})`;
const EXTRA = (PED) => `(SELECT COUNT(*) FROM ${PED}.extra_classe_horario x WHERE x.LIG_ID_SALA = ${T}.ID_SALA)`;
const REPOSICOES = (PED) => `(SELECT COUNT(*) FROM ${PED}.pauta_aula_reposicao r WHERE r.LIG_ID_SALA = ${T}.ID_SALA)`;
const TOTAL_USOS = (PED) => `(SELECT COUNT(*) FROM ${PED}.turma_horario h WHERE h.LIG_ID_SALA = ${T}.ID_SALA) + ${EXTRA(PED)} + ${REPOSICOES(PED)}`;

const usos = ({ PED }) => [
	{ nome: 'horário(s) de turma', sql: `SELECT COUNT(*) qtd FROM ${PED}.turma_horario WHERE LIG_ID_SALA = :codigo` },
	{ nome: 'horário(s) de atividade extra classe', sql: `SELECT COUNT(*) qtd FROM ${PED}.extra_classe_horario WHERE LIG_ID_SALA = :codigo` },
	{ nome: 'reposição(ões) de aula', sql: `SELECT COUNT(*) qtd FROM ${PED}.pauta_aula_reposicao WHERE LIG_ID_SALA = :codigo` },
];

const listaEmpresas = (consultar, PRI, cond) => consultar(`SELECT e.FILIAL valor,
	CONCAT(e.FILIAL, ' - ', ${NOME_EMPRESA('e')}, IF(TRIM(IFNULL(e.CIDADE, '')) <> '', CONCAT(' (', TRIM(e.CIDADE), IF(TRIM(IFNULL(e.ESTADO, '')) <> '', CONCAT('/', TRIM(e.ESTADO)), ''), ')'), '')) texto
	FROM ${PRI}.empresas e WHERE 1 = 1 ${cond} ORDER BY e.FILIAL`);

module.exports = {
	chave: 'salas',
	tela: 'pedagogia_salas',
	item: '1058',
	tabela: 'sala',
	pk: 'ID_SALA',
	alias: T,
	nome: { singular: 'sala', plural: 'salas', artigo: 'a' },
	datas: { cadastro: 'DATA_CADASTRO', alteracao: 'DATA_ALTERACAO' },
	semUso: 'desmarque-a e exclua as demais, ou inative a sala (ela continua nos horários e reposições que já a usam)',

	joins: ({ PRI }) => `LEFT JOIN ${PRI}.empresas se ON se.FILIAL = ${T}.LIG_ID_EMPRESA`,
	restricao: (req) => filiais.condicao(req, `${T}.LIG_ID_EMPRESA`),

	select: ({ PED }) => `${T}.ID_SALA codigo, ${T}.DESCRICAO descricao, ${T}.LIG_ID_EMPRESA empresa, IFNULL(${NOME_EMPRESA('se')}, '') nome_empresa,
		CONCAT(IFNULL(TRIM(se.CIDADE), ''), IF(TRIM(IFNULL(se.ESTADO, '')) <> '', CONCAT('/', TRIM(se.ESTADO)), '')) cidade_empresa,
		${ATIVO} ativo, IFNULL(${T}.OBS, '') obs, ${data('DATA_CADASTRO')} data_cadastro, ${data('DATA_ALTERACAO')} data_alteracao,
		${TURMAS(PED)} qtd_turmas, ${MINUTOS_SEMANA(PED)} minutos_semana`,
	busca: { textos: [`${T}.DESCRICAO`, `${T}.OBS`], codigos: [`${T}.ID_SALA`] },
	filtros: {
		ativo: (v) => (v === 'S' ? [`${T}.SITUACAO <> 'False'`] : v === 'N' ? [`${T}.SITUACAO = 'False'`] : null),
		empresa: (v) => (/^\d+$/.test(v) ? [`${T}.LIG_ID_EMPRESA = :filtro_empresa`, { filtro_empresa: Number(v) }] : null),
	},
	ordenacoes: {
		codigo: `${T}.ID_SALA`, descricao: `${T}.DESCRICAO`, empresa: `${T}.LIG_ID_EMPRESA`, nome_empresa: 'nome_empresa', ativo: 'ativo',
		obs: `${T}.OBS`, qtd_turmas: 'qtd_turmas', minutos_semana: 'minutos_semana',
		data_cadastro: `${T}.DATA_CADASTRO`, data_alteracao: `${T}.DATA_ALTERACAO`, empresa_sala: `nome_empresa, ${T}.DESCRICAO`,
	},
	// Como a consulta do desktop: empresa e, dentro dela, a sala
	ordemPadrao: 'empresa_sala',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.ID_SALA` },
		descricao: { rotulo: 'Nome da sala', grupo: 'Identificação', tipo: 'texto', sql: `${T}.DESCRICAO` },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: `${T}.LIG_ID_EMPRESA` },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: ATIVO },
		obs: { rotulo: 'Observações', grupo: 'Identificação', tipo: 'texto', sql: `IFNULL(${T}.OBS, '')` },
		get qtd_turmas() { return { rotulo: 'Turmas em andamento na sala', grupo: 'Uso', tipo: 'numero', sql: TURMAS(banco()) }; },
		get qtd_horarios() { return { rotulo: 'Horários semanais (turmas em andamento)', grupo: 'Uso', tipo: 'numero', sql: HORARIOS(banco()) }; },
		get minutos_semana() { return { rotulo: 'Ocupação semanal (minutos)', grupo: 'Uso', tipo: 'numero', sql: MINUTOS_SEMANA(banco()), ajuda: 'Soma dos horários das turmas em andamento, em minutos (60 = 1 hora).' }; },
		get qtd_extra() { return { rotulo: 'Horários de atividade extra classe', grupo: 'Uso', tipo: 'numero', sql: EXTRA(banco()) }; },
		get qtd_reposicoes() { return { rotulo: 'Reposições de aula', grupo: 'Uso', tipo: 'numero', sql: REPOSICOES(banco()) }; },
		get qtd_usos() { return { rotulo: 'Usos (horários, extra classe e reposições)', grupo: 'Uso', tipo: 'numero', sql: `(${TOTAL_USOS(banco())})`, ajuda: 'Tudo o que impede a exclusão, inclusive turmas encerradas.' }; },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: data('DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Data de alteração', grupo: 'Datas', tipo: 'data', sql: data('DATA_ALTERACAO') },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Sala', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		nome_empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'nome_empresa', ordem: 'nome_empresa' },
		qtd_turmas: { rotulo: 'Turmas', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_turmas', ordem: 'qtd_turmas' },
		minutos_semana: { rotulo: 'Ocupação semanal', grupo: 'Uso', tipo: 'horas', padrao: true, dado: 'minutos_semana', ordem: 'minutos_semana' },
		get qtd_horarios() { return { rotulo: 'Horários na semana', grupo: 'Uso', tipo: 'numero', sql: HORARIOS(banco()) }; },
		get qtd_extra() { return { rotulo: 'Extra classe', grupo: 'Uso', tipo: 'numero', sql: EXTRA(banco()) }; },
		get qtd_reposicoes() { return { rotulo: 'Reposições', grupo: 'Uso', tipo: 'numero', sql: REPOSICOES(banco()) }; },
		obs: { rotulo: 'Observações', grupo: 'Identificação', tipo: 'texto', dado: 'obs', ordem: 'obs' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	}),
	atalhos: [
		{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'qtd_usos', operador: 'igual', valor: 0 }] } },
		{ nome: 'Inativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'igual', valor: 'N' }] } },
		{ nome: 'Com observação', definicao: { op: 'E', itens: [{ campo: 'obs', operador: 'preenchido' }] } },
	],

	/** Listas da tela: empresas liberadas ao usuário (filtro e campo do formulário). */
	async opcoes({ consultar, PRI }, req) {
		const empresas = await listaEmpresas(consultar, PRI, await filiais.condicao(req, 'e.FILIAL'));
		return { empresas };
	},
	async opcoesFiltro({ consultar, PRI }, req) {
		const empresas = await listaEmpresas(consultar, PRI, await filiais.condicao(req, 'e.FILIAL'));
		return { empresa: empresas.map((x) => ({ valor: String(x.valor), texto: x.texto })) };
	},

	/** Prévia: ocupação da semana (horários das turmas em andamento), próximas atividades extra classe e reposições. */
	async resumo(r, { consultar, PED, PUB }) {
		const [horarios, extras, reposicoes, [contagens]] = await Promise.all([
			consultar(`SELECT h.DIA_SEMANA dia, ${ORDEM_DIA('h.DIA_SEMANA')} ordem_dia, TIME_FORMAT(h.HORA_INICIAL, '%H:%i') inicio, TIME_FORMAT(h.HORA_FINAL, '%H:%i') fim,
				t.ID_TURMA turma, IFNULL(t.DESCRICAO, '') nome_turma, IFNULL(v.NOME, '') professor
				FROM ${PED}.turma_horario h JOIN ${PED}.turma t ON t.ID_TURMA = h.LIG_ID_TURMA
				LEFT JOIN ${PUB}.cad_vend v ON v.CODIGO = h.LIG_ID_PROFESSOR
				WHERE h.LIG_ID_SALA = :codigo AND ${EM_ANDAMENTO('t')}
				ORDER BY ordem_dia, h.HORA_INICIAL, t.DESCRICAO LIMIT 80`, { codigo: r.codigo }).catch(() => []),
			consultar(`SELECT DATE_FORMAT(x.DATA_ATIVIDADE, '%Y-%m-%d') data, TIME_FORMAT(x.HORA_INICIAL, '%H:%i') inicio, TIME_FORMAT(x.HORA_FINAL, '%H:%i') fim,
				IFNULL(e.DESCRICAO, '') atividade
				FROM ${PED}.extra_classe_horario x LEFT JOIN ${PED}.extra_classe e ON e.ID_EXTRA_CLASSE = x.LIG_ID_EXTRA_CLASSE
				WHERE x.LIG_ID_SALA = :codigo AND x.DATA_ATIVIDADE >= CURDATE() ORDER BY x.DATA_ATIVIDADE, x.HORA_INICIAL LIMIT 10`, { codigo: r.codigo }).catch(() => []),
			consultar(`SELECT DATE_FORMAT(p.DATA_REPOSICAO, '%Y-%m-%d') data, TIME_FORMAT(p.HORA_INICIO, '%H:%i') inicio, TIME_FORMAT(p.HORA_FIM, '%H:%i') fim,
				IFNULL(t.DESCRICAO, '') nome_turma, IFNULL(v.NOME, '') professor
				FROM ${PED}.pauta_aula_reposicao p LEFT JOIN ${PED}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA
				LEFT JOIN ${PUB}.cad_vend v ON v.CODIGO = p.LIG_ID_PROFESSOR
				WHERE p.LIG_ID_SALA = :codigo AND p.DATA_REPOSICAO >= CURDATE() ORDER BY p.DATA_REPOSICAO, p.HORA_INICIO LIMIT 10`, { codigo: r.codigo }).catch(() => []),
			consultar(`SELECT
				(SELECT COUNT(*) FROM ${PED}.turma_horario WHERE LIG_ID_SALA = :codigo) qtd_horarios_total,
				(SELECT COUNT(*) FROM ${PED}.extra_classe_horario WHERE LIG_ID_SALA = :codigo) qtd_extra,
				(SELECT COUNT(*) FROM ${PED}.pauta_aula_reposicao WHERE LIG_ID_SALA = :codigo) qtd_reposicoes`, { codigo: r.codigo }).catch(() => [{}]),
		]);
		const n = (x) => Number(x) || 0;
		return {
			...r, horarios, extras, reposicoes,
			qtd_horarios_total: n(contagens && contagens.qtd_horarios_total), qtd_extra: n(contagens && contagens.qtd_extra), qtd_reposicoes: n(contagens && contagens.qtd_reposicoes),
		};
	},

	async montar(body, { v, consultar, PRI, req }) {
		const dados = {
			DESCRICAO: v.texto('descricao', 'o nome da sala', { max: 100, obrigatorio: true }),
			LIG_ID_EMPRESA: v.inteiro('empresa', 'a empresa', { min: 1, obrigatorio: true }),
			SITUACAO: v.sn('ativo', 'S') === 'N' ? 'False' : 'True',
			OBS: v.bruto('obs').slice(0, 5000),
		};
		if (v.bruto('obs').length > 5000) v.problema('As observações devem ter até 5.000 caracteres');
		if (dados.LIG_ID_EMPRESA) {
			const [empresa] = await consultar(`SELECT FILIAL FROM ${PRI}.empresas WHERE FILIAL = :filial`, { filial: dados.LIG_ID_EMPRESA });
			if (!empresa) v.problema(`A empresa ${dados.LIG_ID_EMPRESA} não existe`);
			else if (!(await filiais.liberada(req, dados.LIG_ID_EMPRESA))) v.problema(`A empresa ${dados.LIG_ID_EMPRESA} não está liberada para você (Colaboradores > Liberação de filial)`);
		}
		return { dados };
	},
	unico: [{ colunas: ['LIG_ID_EMPRESA', 'DESCRICAO'], mensagem: 'Já existe uma sala com este nome nesta empresa' }],

	usos,
	rotulos: { descricao: 'Nome da sala', empresa: 'Empresa', ativo: 'Situação', obs: 'Observações' },
	paraLog: (r) => ({
		descricao: r.descricao, empresa: r.empresa ? `${r.empresa} - ${r.nome_empresa}` : '', ativo: r.ativo === 'N' ? 'Inativa' : 'Ativa', obs: r.obs || '',
	}),
	descricao: (r) => `${r.descricao}${r.nome_empresa ? ` - ${r.nome_empresa}` : ''}`,
};
