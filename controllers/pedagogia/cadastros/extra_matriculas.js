/*
 * Pedagogia > Atividade extra classe > Matrículas (tabela extra_classe_matricula do banco da Pedagogia). Desktop:
 * PEDAGOGICO/forms_consulta/u_consultaextraclassematricula.pas, forms_cadastro/u_cadastroextraclassematricula.pas e
 * data_module/u_dm_extra_classe.pas, com as decisões de 22/12/2026:
 *   - liga uma pessoa (cadastro de clientes) a uma atividade, com observação e situação; não gera contrato nem financeiro;
 *   - matrícula nova só em atividade ativa e não concluída; a pessoa não pode ter duas matrículas ativas na mesma atividade;
 *   - capacidade: conta só as matrículas ativas; acima dela, 463.08 e confirmação (../extra_classe_acoes.js);
 *   - com chamada lançada, a matrícula não troca de pessoa nem de atividade e não é excluída (409; o caminho é inativar);
 *   - visível quando a atividade é visível ao usuário (empresas das salas das aulas, ./extra_classes.js).
 * Permissão 463: .01 consultar, .05 matricular (nova, alterar e remover: no desktop abriam sem permissão).
 */

const { rtfParaTexto } = require('../../../utils/rtf_texto');
const atividades = require('./extra_classes');

const M = 'm';
const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');
const data = (coluna) => `DATE_FORMAT(NULLIF(${M}.${coluna}, '0000-00-00'), '%Y-%m-%d')`;
const ATIVO = `IF(${atividades.MAT_ATIVA(M)}, 'S', 'N')`;
const CONTAR = (PED, valor) => `(SELECT COUNT(*) FROM ${PED}.extra_classe_pauta p WHERE p.LIG_ID_MATRICULA = ${M}.ID_MATRICULA AND p.PRESENCA = '${valor}')`;
const PERC = (PED) => `(SELECT ROUND(100 * SUM(p.PRESENCA = 'True') / NULLIF(SUM(p.PRESENCA IN ('True', 'False')), 0), 1) FROM ${PED}.extra_classe_pauta p WHERE p.LIG_ID_MATRICULA = ${M}.ID_MATRICULA)`;
const TELEFONE = `COALESCE(NULLIF(TRIM(c.CELULAR), ''), NULLIF(TRIM(c.TELEFONE_RES), ''), NULLIF(TRIM(c.TELEFONE_COM), ''), '')`;
const CONCLUIDA = `IF(x.CONCLUIDO = 'S', 'S', 'N')`;
/** Telefone de preenchimento, "(00)0000-0000" ou "(  )    -", não aparece. */
const telefoneUtil = (t) => (/[1-9]/.test(String(t || '')) ? String(t).trim() : '');

module.exports = {
	chave: 'extra_matriculas',
	tela: 'pedagogia_extra_matriculas',
	item: '463',
	tabela: 'extra_classe_matricula',
	pk: 'ID_MATRICULA',
	alias: M,
	nome: { singular: 'matrícula', plural: 'matrículas', artigo: 'a' },
	datas: { cadastro: 'DATA_CADASTRO', alteracao: 'DATA_ALTERACAO' },
	semUso: 'desmarque-a e exclua as demais, ou inative a matrícula (a chamada continua registrada)',
	telefoneUtil,

	joins: ({ PED, PUB }) => `JOIN ${PED}.extra_classe x ON x.ID_EXTRA_CLASSE = ${M}.LIG_ID_EXTRA_CLASSE
		LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = ${M}.LIG_ID_PESSOA
		LEFT JOIN ${PUB}.cad_status xt ON xt.CODIGO = x.LIG_ID_STATUS`,
	restricao: (req) => atividades.restricao(req),

	select: ({ PED }) => `${M}.ID_MATRICULA codigo, ${M}.LIG_ID_EXTRA_CLASSE atividade, x.DESCRICAO nome_atividade, IFNULL(TRIM(xt.DESCRICAO), '') nome_tipo, IFNULL(xt.COR, 0) cor_status,
		${CONCLUIDA} atividade_concluida, ${M}.LIG_ID_PESSOA pessoa, IFNULL(c.NOME, '') nome_pessoa, IFNULL(c.CPF, '') cpf, ${TELEFONE} telefone,
		IFNULL(c.EMAIL, '') email, IFNULL(c.CIDADE, '') cidade, IFNULL(c.ESTADO, '') uf, ${M}.OBS_GERAL obs, ${ATIVO} ativo,
		${data('DATA_CADASTRO')} data_cadastro, ${data('DATA_ALTERACAO')} data_alteracao, ${CONTAR(PED, 'True')} presencas, ${CONTAR(PED, 'False')} faltas, ${PERC(PED)} perc_presenca`,
	busca: { textos: ['c.NOME', 'c.APELIDO', 'c.CPF', 'x.DESCRICAO'], codigos: [`${M}.ID_MATRICULA`, `${M}.LIG_ID_PESSOA`] },
	filtros: {
		ativo: (v) => (['S', 'N'].includes(v) ? [`${ATIVO} = :filtro_ativo`, { filtro_ativo: v }] : null),
		concluido: (v) => (['S', 'N'].includes(v) ? [`${CONCLUIDA} = :filtro_concluido`, { filtro_concluido: v }] : null),
		atividade: (v) => (/^\d+$/.test(v) ? [`${M}.LIG_ID_EXTRA_CLASSE = :filtro_atividade`, { filtro_atividade: Number(v) }] : null),
		tipo: (v) => (/^\d+$/.test(v) ? ['x.LIG_ID_STATUS = :filtro_tipo', { filtro_tipo: Number(v) }] : null),
		pessoa: (v) => (/^\d+$/.test(v) ? [`${M}.LIG_ID_PESSOA = :filtro_pessoa`, { filtro_pessoa: Number(v) }] : null),
	},
	ordenacoes: {
		codigo: `${M}.ID_MATRICULA`, nome_pessoa: 'c.NOME', nome_atividade: 'x.DESCRICAO', nome_tipo: 'nome_tipo', cidade: 'c.CIDADE', presencas: 'presencas',
		faltas: 'faltas', perc_presenca: 'perc_presenca', ativo: 'ativo', atividade_concluida: 'atividade_concluida', data_cadastro: `${M}.DATA_CADASTRO`, data_alteracao: `${M}.DATA_ALTERACAO`,
	},
	ordemPadrao: 'nome_pessoa',

	campos: () => ({
		codigo: { rotulo: 'Número da matrícula', grupo: 'Matrícula', tipo: 'numero', sql: `${M}.ID_MATRICULA` },
		atividade: { rotulo: 'Atividade', grupo: 'Atividade', tipo: 'lista', sql: `${M}.LIG_ID_EXTRA_CLASSE` },
		tipo: { rotulo: 'Tipo de atividade', grupo: 'Atividade', tipo: 'lista', sql: 'x.LIG_ID_STATUS' },
		atividade_concluida: { rotulo: 'Atividade concluída', grupo: 'Atividade', tipo: 'sn', sql: CONCLUIDA },
		pessoa: { rotulo: 'Código do aluno', grupo: 'Aluno', tipo: 'numero', sql: `${M}.LIG_ID_PESSOA` },
		nome_pessoa: { rotulo: 'Nome do aluno', grupo: 'Aluno', tipo: 'texto', sql: 'c.NOME' },
		cpf: { rotulo: 'CPF', grupo: 'Aluno', tipo: 'texto', sql: 'c.CPF' },
		cidade: { rotulo: 'Cidade', grupo: 'Aluno', tipo: 'texto', sql: 'c.CIDADE' },
		uf: { rotulo: 'UF', grupo: 'Aluno', tipo: 'texto', sql: 'c.ESTADO' },
		ativo: { rotulo: 'Matrícula ativa', grupo: 'Matrícula', tipo: 'sn', sql: ATIVO },
		get presencas() { return { rotulo: 'Presenças', grupo: 'Frequência', tipo: 'numero', sql: CONTAR(banco(), 'True') }; },
		get faltas() { return { rotulo: 'Faltas', grupo: 'Frequência', tipo: 'numero', sql: CONTAR(banco(), 'False') }; },
		get perc_presenca() { return { rotulo: '% de presença', grupo: 'Frequência', tipo: 'numero', sql: PERC(banco()), ajuda: 'Vazia enquanto não há chamada.' }; },
		obs: { rotulo: 'Observações', grupo: 'Matrícula', tipo: 'texto', sql: `IFNULL(${M}.OBS_GERAL, '')` },
		data_cadastro: { rotulo: 'Data da matrícula', grupo: 'Datas', tipo: 'data', sql: data('DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Data de alteração', grupo: 'Datas', tipo: 'data', sql: data('DATA_ALTERACAO') },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Matrícula', grupo: 'Matrícula', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome_pessoa: { rotulo: 'Aluno', grupo: 'Aluno', tipo: 'titulo', fixa: true, padrao: true, dado: 'nome_pessoa', ordem: 'nome_pessoa' },
		nome_atividade: { rotulo: 'Atividade', grupo: 'Atividade', tipo: 'texto', padrao: true, dado: 'nome_atividade', ordem: 'nome_atividade' },
		nome_tipo: { rotulo: 'Tipo', grupo: 'Atividade', tipo: 'status', padrao: true, dado: 'nome_tipo', ordem: 'nome_tipo' },
		atividade_concluida: { rotulo: 'Atividade concluída', grupo: 'Atividade', tipo: 'sn', dado: 'atividade_concluida', ordem: 'atividade_concluida' },
		telefone: { rotulo: 'Telefone', grupo: 'Aluno', tipo: 'texto', padrao: true, dado: 'telefone' },
		email: { rotulo: 'E-mail', grupo: 'Aluno', tipo: 'texto', dado: 'email' },
		cpf: { rotulo: 'CPF', grupo: 'Aluno', tipo: 'texto', dado: 'cpf' },
		cidade: { rotulo: 'Cidade', grupo: 'Aluno', tipo: 'texto', dado: 'cidade', ordem: 'cidade' },
		uf: { rotulo: 'UF', grupo: 'Aluno', tipo: 'texto', dado: 'uf' },
		presencas: { rotulo: 'Presenças', grupo: 'Frequência', tipo: 'numero', dado: 'presencas', ordem: 'presencas' },
		faltas: { rotulo: 'Faltas', grupo: 'Frequência', tipo: 'numero', dado: 'faltas', ordem: 'faltas' },
		perc_presenca: { rotulo: '% presença', grupo: 'Frequência', tipo: 'percentual', padrao: true, dado: 'perc_presenca', ordem: 'perc_presenca' },
		data_cadastro: { rotulo: 'Matriculado em', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
		ativo: { rotulo: 'Situação', grupo: 'Matrícula', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		obs: { rotulo: 'Observações', grupo: 'Matrícula', tipo: 'texto', dado: 'obs' },
	}),
	atalhos: [
		{ nome: 'Com falta', definicao: { op: 'E', itens: [{ campo: 'faltas', operador: 'maior', valor: 0 }] } },
		{ nome: 'Presença abaixo de 75%', definicao: { op: 'E', itens: [{ campo: 'perc_presenca', operador: 'menor', valor: 75 }] } },
	],

	/** Observação em texto (o desktop grava RTF), telefone útil e números. */
	linha(r) {
		r.obs = rtfParaTexto(r.obs || '');
		r.telefone = telefoneUtil(r.telefone);
		['atividade', 'pessoa', 'presencas', 'faltas'].forEach((c) => { r[c] = Number(r[c]) || 0; });
		r.perc_presenca = r.perc_presenca === null || r.perc_presenca === undefined ? null : Number(r.perc_presenca);
		return r;
	},
	detalhar(r) { module.exports.linha(r); },

	async opcoes({ consultar, PED, PUB }, req) {
		const [lista, tipos] = await Promise.all([
			consultar(`SELECT x.ID_EXTRA_CLASSE valor, x.DESCRICAO texto, IF(x.SITUACAO = 'False', 'N', 'S') ativo FROM ${PED}.extra_classe x
				WHERE 1 = 1 ${await atividades.restricao(req)} ORDER BY x.DESCRICAO`),
			atividades.listaTipos(consultar, PUB, PED),
		]);
		return { atividades: lista, tipos };
	},
	async opcoesFiltro(c, req) {
		const o = await module.exports.opcoes(c, req);
		const lista = (l) => l.map((i) => ({ valor: String(i.valor), texto: i.texto }));
		return { atividade: lista(o.atividades), tipo: lista(o.tipos) };
	},

	/** Prévia: a atividade (aulas) e a presença em cada data. */
	async resumo(r, { consultar, PED }) {
		const aulas = await consultar(`SELECT DATE_FORMAT(h.DATA_ATIVIDADE, '%Y-%m-%d') data, TIME_FORMAT(h.HORA_INICIAL, '%H:%i') inicio, TIME_FORMAT(h.HORA_FINAL, '%H:%i') fim,
			IFNULL(s.DESCRICAO, '') sala, (SELECT IF(p.PRESENCA = 'True', 'S', IF(p.PRESENCA = 'False', 'N', '')) FROM ${PED}.extra_classe_pauta p
				WHERE p.LIG_ID_MATRICULA = :codigo AND p.DATA_AULA = h.DATA_ATIVIDADE ORDER BY p.ID_CHAMADA LIMIT 1) presente
			FROM ${PED}.extra_classe_horario h LEFT JOIN ${PED}.sala s ON s.ID_SALA = h.LIG_ID_SALA
			WHERE h.LIG_ID_EXTRA_CLASSE = :atividade ORDER BY h.DATA_ATIVIDADE, h.HORA_INICIAL`, { codigo: r.codigo, atividade: r.atividade });
		return { ...r, aulas };
	},

	async montar(body, { v, consultar, PED, PUB, req, atual, codigoAtual }) {
		const dados = {
			LIG_ID_EXTRA_CLASSE: v.inteiro('atividade', 'a atividade', { min: 1, obrigatorio: true }),
			LIG_ID_PESSOA: v.inteiro('pessoa', 'o aluno', { min: 1, obrigatorio: true }),
			SITUACAO: v.sn('ativo', 'S') === 'N' ? 'False' : 'True',
		};
		const obs = v.bruto('obs');
		if (obs.length > 5000) v.problema('As observações devem ter até 5.000 caracteres');
		dados.OBS_GERAL = atividades.latin1(obs.slice(0, 5000));

		const trocouAtividade = !atual || Number(atual.atividade) !== dados.LIG_ID_EXTRA_CLASSE;
		const trocouPessoa = !atual || Number(atual.pessoa) !== dados.LIG_ID_PESSOA;
		if (dados.LIG_ID_EXTRA_CLASSE && trocouAtividade) {
			const [a] = await consultar(`SELECT x.ID_EXTRA_CLASSE, x.SITUACAO situacao, x.CONCLUIDO concluido FROM ${PED}.extra_classe x
				WHERE x.ID_EXTRA_CLASSE = :a ${await atividades.restricao(req)}`, { a: dados.LIG_ID_EXTRA_CLASSE });
			if (!a) v.problema(`A atividade ${dados.LIG_ID_EXTRA_CLASSE} não existe`);
			else if (a.situacao === 'False') v.problema('A atividade está inativa e não aceita matrículas');
			else if (a.concluido === 'S') v.problema('A atividade está concluída e não aceita matrículas');
		}
		if (dados.LIG_ID_PESSOA && trocouPessoa) {
			const [p] = await consultar(`SELECT CODIGO FROM ${PUB}.cad_clie WHERE CODIGO = :p`, { p: dados.LIG_ID_PESSOA });
			if (!p) v.problema(`O aluno ${dados.LIG_ID_PESSOA} não existe no cadastro de clientes`);
		}
		if (atual && (trocouAtividade || trocouPessoa) && Number(atual.presencas) + Number(atual.faltas) > 0) {
			v.problema('A matrícula já tem chamada: não dá para trocar o aluno nem a atividade (inative esta e faça outra matrícula)');
		}
		if (dados.SITUACAO === 'True' && dados.LIG_ID_EXTRA_CLASSE && dados.LIG_ID_PESSOA) {
			const [repetida] = await consultar(`SELECT m.ID_MATRICULA codigo FROM ${PED}.extra_classe_matricula m
				WHERE m.LIG_ID_EXTRA_CLASSE = :a AND m.LIG_ID_PESSOA = :p AND ${atividades.MAT_ATIVA('m')} AND m.ID_MATRICULA <> :atual LIMIT 1`,
			{ a: dados.LIG_ID_EXTRA_CLASSE, p: dados.LIG_ID_PESSOA, atual: codigoAtual || 0 });
			if (repetida) v.problema(`O aluno já tem uma matrícula ativa nesta atividade (nº ${repetida.codigo})`);
		}
		return { dados };
	},

	usos: ({ PED }) => [{ nome: 'presença(s) ou falta(s) na chamada', sql: `SELECT COUNT(*) qtd FROM ${PED}.extra_classe_pauta WHERE LIG_ID_MATRICULA = :codigo` }],
	rotulos: { atividade: 'Atividade', pessoa: 'Aluno', ativo: 'Matrícula ativa', obs: 'Observações' },
	paraLog: (r) => ({ atividade: `${r.atividade} - ${r.nome_atividade}`, pessoa: `${r.pessoa} - ${r.nome_pessoa}`, ativo: r.ativo === 'N' ? 'Não' : 'Sim', obs: r.obs || '' }),
	descricao: (r) => `${r.nome_pessoa || `Aluno ${r.pessoa}`} em ${r.nome_atividade}`,
};
