/*
 * Pedagogia > Turmas > Transferências: alunos transferidos de uma turma para outra (tabela contrato_turma do banco da
 * Pedagogia). Desktop: PEDAGOGICO/forms_consulta/u_consultaturmatransferencia.pas, forms_cadastro/
 * u_cadastroturmatransferencia.pas e data_module/u_dm_turma.pas (TransferirAlunoTurma, ImprimirTermo), com as decisões de
 * 22/12/2026:
 *   - cada transferência é a linha da turma de origem que foi fechada (SITUACAO 'False') com a turma de destino
 *     (LIG_ID_TURMA_DESTINO), a data e a observação; a linha nova do aluno na turma de destino é a "entrada" dele lá.
 *     Aluno removido da turma (SITUACAO 'False' sem destino) não é transferência (o desktop listava os dois);
 *   - a listagem, a prévia e a alteração da observação passam por este motor; transferir, desfazer e o termo ficam em
 *     ../transferencia_acoes.js;
 *   - só as transferências das turmas de origem das empresas liberadas ao usuário (Liberação de filial).
 * Permissão 1062 - Transferências (.01 Consultar, .02 Transferir, .03 Alterar observação, .04 Desfazer, .05 Relatórios).
 */

const filiais = require('../../../utils/filiais_usuario');
const turmas = require('./turmas');

const A = 'ct';
const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');
const NOME_EMPRESA = (e) => `COALESCE(NULLIF(TRIM(${e}.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(${e}.NOME_FANTASIA), ''), ${e}.RAZAO_SOCIAL)`;
// Empresa da transferência: a da turma de origem
const EMPRESA = () => turmas.EMPRESA(banco(), 'tor');
// Só as linhas que são transferência (fechadas com a turma de destino)
const SO_TRANSFERENCIAS = `${A}.SITUACAO = 'False' AND ${A}.LIG_ID_TURMA_DESTINO IS NOT NULL AND ${A}.LIG_ID_TURMA_DESTINO <> 0`;
const DATA = `NULLIF(${A}.DATA_TRANSFERENCIA, '0000-00-00')`;

// Entrada do aluno na turma de destino: a primeira linha dele lá depois desta
const ENTRADA = () => `(SELECT MIN(cd.ID_CONTROLE) FROM ${banco()}.contrato_turma cd
	WHERE cd.LIG_ID_CONTRATO = ${A}.LIG_ID_CONTRATO AND cd.LIG_ID_TURMA_ORIGEM = ${A}.LIG_ID_TURMA_DESTINO AND cd.ID_CONTROLE > ${A}.ID_CONTROLE)`;
const SITUACAO_DESTINO = () => `(SELECT CASE WHEN cd.SITUACAO = 'True' THEN 'ATIVO' WHEN cd.LIG_ID_TURMA_DESTINO IS NOT NULL AND cd.LIG_ID_TURMA_DESTINO <> 0 THEN 'TRANSFERIDO' ELSE 'REMOVIDO' END
	FROM ${banco()}.contrato_turma cd WHERE cd.ID_CONTROLE = ${ENTRADA()})`;
const SITUACOES_DESTINO = { ATIVO: 'Na turma de destino', TRANSFERIDO: 'Transferido de novo', REMOVIDO: 'Removido da turma de destino', FORA: 'Sem entrada na turma de destino' };

const listaEmpresas = (consultar, PRI, cond) => consultar(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', ${NOME_EMPRESA('e')}) texto
	FROM ${PRI}.empresas e WHERE 1 = 1 ${cond} ORDER BY e.FILIAL`);

const dataBr = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('/') : '');

/** OBS é latin1 no banco: caracteres fora dele (emoji etc.) viram "?" em vez de derrubar a gravação. */
const latin1 = (texto) => String(texto || '').replace(/[^\u0000-\u00ff]/gu, '?');

module.exports = {
	chave: 'transferencias',
	tela: 'pedagogia_transferencias',
	item: '1062',
	tabela: 'contrato_turma',
	pk: 'ID_CONTROLE',
	alias: A,
	nome: { singular: 'transferência', plural: 'transferências', artigo: 'a' },
	EMPRESA,
	SITUACOES_DESTINO,
	latin1,

	preparar: (c) => turmas.preparar(c),

	joins: ({ PED, PRI, PUB }) => `JOIN ${PED}.turma tor ON tor.ID_TURMA = ${A}.LIG_ID_TURMA_ORIGEM
		LEFT JOIN ${PED}.turma tde ON tde.ID_TURMA = ${A}.LIG_ID_TURMA_DESTINO
		LEFT JOIN ${PED}.curso c ON c.ID_CURSO = tor.LIG_ID_CURSO
		LEFT JOIN ${PRI}.cad_orca o ON o.CODIGO = ${A}.LIG_ID_CONTRATO
		LEFT JOIN ${PUB}.cad_clie cl ON cl.CODIGO = o.CLIENTE
		LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = o.STATUS
		LEFT JOIN ${PRI}.empresas te ON te.FILIAL = ${EMPRESA()}`,
	restricao: async (req) => ` AND ${SO_TRANSFERENCIAS} ${await filiais.condicao(req, EMPRESA())}`,

	select: () => `${A}.ID_CONTROLE codigo, ${A}.LIG_ID_CONTRATO contrato, o.CLIENTE aluno, IFNULL(cl.NOME, '') nome_aluno,
		IFNULL(TRIM(st.DESCRICAO), '') status_contrato, IFNULL(st.COR, 0) cor_status,
		tor.LIG_ID_CURSO curso, IFNULL(c.DESCRICAO, '') nome_curso, IFNULL(c.SIGLA, '') sigla_curso,
		${A}.LIG_ID_TURMA_ORIGEM turma_origem, tor.DESCRICAO nome_turma_origem, ${A}.LIG_ID_TURMA_DESTINO turma_destino, IFNULL(tde.DESCRICAO, '') nome_turma_destino,
		DATE_FORMAT(${DATA}, '%Y-%m-%d') data, DATE_FORMAT(NULLIF(${A}.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d') entrada_origem,
		IFNULL(${A}.OBS, '') obs, ${ENTRADA()} entrada_destino, IFNULL(${SITUACAO_DESTINO()}, 'FORA') situacao_destino,
		${EMPRESA()} empresa, IFNULL(${NOME_EMPRESA('te')}, '') nome_empresa`,
	busca: { textos: ['cl.NOME', 'tor.DESCRICAO', 'tde.DESCRICAO', 'c.DESCRICAO', `${A}.OBS`], codigos: [`${A}.LIG_ID_CONTRATO`, `${A}.ID_CONTROLE`] },
	filtros: {
		empresa: (v) => (/^\d+$/.test(v) ? [`${EMPRESA()} = :filtro_empresa`, { filtro_empresa: Number(v) }] : null),
		curso: (v) => (/^\d+$/.test(v) ? ['tor.LIG_ID_CURSO = :filtro_curso', { filtro_curso: Number(v) }] : null),
		turma_origem: (v) => (/^\d+$/.test(v) ? [`${A}.LIG_ID_TURMA_ORIGEM = :filtro_origem`, { filtro_origem: Number(v) }] : null),
		turma_destino: (v) => (/^\d+$/.test(v) ? [`${A}.LIG_ID_TURMA_DESTINO = :filtro_destino`, { filtro_destino: Number(v) }] : null),
		// Atalho de Turmas > Mais ações: as transferências que saíram da turma ou chegaram nela
		turma: (v) => (/^\d+$/.test(v) ? [`(${A}.LIG_ID_TURMA_ORIGEM = :filtro_turma OR ${A}.LIG_ID_TURMA_DESTINO = :filtro_turma)`, { filtro_turma: Number(v) }] : null),
		contrato: (v) => (/^\d+$/.test(v) ? [`${A}.LIG_ID_CONTRATO = :filtro_contrato`, { filtro_contrato: Number(v) }] : null),
		data_de: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? [`${DATA} >= :filtro_data_de`, { filtro_data_de: v }] : null),
		data_ate: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? [`${DATA} <= :filtro_data_ate`, { filtro_data_ate: v }] : null),
	},
	get ordenacoes() {
		return {
			codigo: `${A}.ID_CONTROLE`, data: DATA, data_desc: `DATEDIFF('2100-01-01', IFNULL(${DATA}, '1900-01-01'))`, nome_aluno: 'nome_aluno',
			contrato: `${A}.LIG_ID_CONTRATO`, nome_curso: 'nome_curso', nome_turma_origem: 'tor.DESCRICAO', nome_turma_destino: 'tde.DESCRICAO',
			nome_empresa: 'nome_empresa', situacao_destino: 'situacao_destino',
		};
	},
	ordemPadrao: 'data_desc',

	campos: () => ({
		contrato: { rotulo: 'Número do contrato', grupo: 'Aluno', tipo: 'numero', sql: `${A}.LIG_ID_CONTRATO` },
		nome_aluno: { rotulo: 'Nome do aluno', grupo: 'Aluno', tipo: 'texto', sql: "IFNULL(cl.NOME, '')" },
		status_contrato: { rotulo: 'Status do contrato', grupo: 'Aluno', tipo: 'lista', sql: 'o.STATUS' },
		data: { rotulo: 'Data da transferência', grupo: 'Transferência', tipo: 'data', sql: `DATE_FORMAT(${DATA}, '%Y-%m-%d')` },
		obs: { rotulo: 'Observação (motivo)', grupo: 'Transferência', tipo: 'texto', sql: `IFNULL(${A}.OBS, '')` },
		get situacao_destino() { return { rotulo: 'Situação na turma de destino', grupo: 'Transferência', tipo: 'lista', valorTexto: true, sql: `IFNULL(${SITUACAO_DESTINO()}, 'FORA')` }; },
		entrada_origem: { rotulo: 'Entrada na turma de origem', grupo: 'Transferência', tipo: 'data', sql: `DATE_FORMAT(NULLIF(${A}.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d')` },
		get empresa() { return { rotulo: 'Empresa', grupo: 'Turmas', tipo: 'lista', sql: EMPRESA() }; },
		curso: { rotulo: 'Curso', grupo: 'Turmas', tipo: 'lista', sql: 'tor.LIG_ID_CURSO' },
		turma_origem: { rotulo: 'Turma de origem', grupo: 'Turmas', tipo: 'lista', sql: `${A}.LIG_ID_TURMA_ORIGEM` },
		turma_destino: { rotulo: 'Turma de destino', grupo: 'Turmas', tipo: 'lista', sql: `${A}.LIG_ID_TURMA_DESTINO` },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Nº', grupo: 'Transferência', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		data: { rotulo: 'Data', grupo: 'Transferência', tipo: 'data', fixa: true, padrao: true, dado: 'data', ordem: 'data' },
		nome_aluno: { rotulo: 'Aluno', grupo: 'Aluno', tipo: 'transferencia_aluno', fixa: true, padrao: true, dado: 'nome_aluno', ordem: 'nome_aluno' },
		turmas: { rotulo: 'Origem → destino', grupo: 'Turmas', tipo: 'transferencia_turmas', padrao: true, dado: 'nome_turma_origem', ordem: 'nome_turma_origem' },
		nome_curso: { rotulo: 'Curso', grupo: 'Turmas', tipo: 'texto', padrao: true, dado: 'nome_curso', ordem: 'nome_curso' },
		obs: { rotulo: 'Observação', grupo: 'Transferência', tipo: 'transferencia_obs', padrao: true, dado: 'obs' },
		situacao_destino: { rotulo: 'Na turma de destino', grupo: 'Transferência', tipo: 'transferencia_situacao', dado: 'situacao_destino', ordem: 'situacao_destino' },
		nome_turma_destino: { rotulo: 'Turma de destino', grupo: 'Turmas', tipo: 'texto', dado: 'nome_turma_destino', ordem: 'nome_turma_destino' },
		status_contrato: { rotulo: 'Status do contrato', grupo: 'Aluno', tipo: 'texto', dado: 'status_contrato' },
		entrada_origem: { rotulo: 'Entrada na origem', grupo: 'Transferência', tipo: 'data', dado: 'entrada_origem' },
		nome_empresa: { rotulo: 'Empresa', grupo: 'Turmas', tipo: 'texto', dado: 'nome_empresa', ordem: 'nome_empresa' },
	}),
	atalhos: [
		{ nome: 'Transferências dos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data', operador: 'ultimos_dias', valor: 30 }] } },
		{ nome: 'Aluno não está mais na turma de destino', definicao: { op: 'E', itens: [{ campo: 'situacao_destino', operador: 'nao_em', valor: ['ATIVO'] }] } },
	],

	/** Listas da tela: empresas liberadas, cursos, turmas (das empresas liberadas) e status de contrato. */
	async opcoes({ consultar, PED, PRI, PUB }, req) {
		await turmas.preparar({ consultar, PED });
		const empresaTurma = turmas.EMPRESA(PED, 't');
		const [empresas, cursos, listaTurmas, status] = await Promise.all([
			listaEmpresas(consultar, PRI, await filiais.condicao(req, 'e.FILIAL')),
			consultar(`SELECT ID_CURSO valor, DESCRICAO texto FROM ${PED}.curso ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT t.ID_TURMA valor, t.DESCRICAO texto, t.LIG_ID_CURSO curso, ${empresaTurma} empresa,
				IF(t.DATA_TERMINO IS NOT NULL AND t.DATA_TERMINO <> '0000-00-00' AND t.DATA_TERMINO < CURDATE(), 'S', 'N') encerrada
				FROM ${PED}.turma t WHERE 1 = 1 ${await filiais.condicao(req, empresaTurma)} ORDER BY t.DESCRICAO`).catch(() => []),
			consultar(`SELECT s.CODIGO valor, TRIM(s.DESCRICAO) texto FROM ${PUB}.cad_status s WHERE s.MOSTRAR_CONTRATO = 'True' ORDER BY s.DESCRICAO`).catch(() => []),
		]);
		return { empresas, cursos, turmas: listaTurmas, status };
	},
	async opcoesFiltro(c, req) {
		const o = await module.exports.opcoes(c, req);
		const lista = (l) => l.map((x) => ({ valor: String(x.valor), texto: x.texto }));
		return {
			empresa: lista(o.empresas), curso: lista(o.cursos), turma_origem: lista(o.turmas), turma_destino: lista(o.turmas), status_contrato: lista(o.status),
			situacao_destino: Object.entries(SITUACOES_DESTINO).map(([valor, texto]) => ({ valor, texto })),
		};
	},

	detalhar(r) {
		['contrato', 'aluno', 'curso', 'turma_origem', 'turma_destino', 'entrada_destino', 'empresa', 'cor_status'].forEach((k) => { r[k] = r[k] === null ? null : Number(r[k]) || 0; });
	},

	/** Alteração: só a observação (o motivo da transferência). */
	async montar(body, { v }) {
		const obs = v.texto('obs', 'a observação (motivo da transferência)', { max: 5000, obrigatorio: true });
		return { dados: { OBS: latin1(obs) } };
	},

	/** Prévia: a transferência, os horários da turma de destino e se dá para desfazer (com o motivo quando não dá). */
	async resumo(r, ctx) {
		const acoes = require('../transferencia_acoes');
		const [horarios, impedimentos, autor] = await Promise.all([
			acoes.horariosDa(ctx, r.turma_destino),
			acoes.impedimentosDesfazer(ctx, r),
			acoes.quemTransferiu(r.codigo),
		]);
		return { ...r, horarios_destino: horarios, pode_desfazer: impedimentos.length ? 'N' : 'S', impedimentos_desfazer: impedimentos, transferido_por: autor };
	},

	usos: () => [],
	semUso: '',
	rotulos: { aluno: 'Aluno', turma_origem: 'Turma de origem', turma_destino: 'Turma de destino', data: 'Data da transferência', obs: 'Observação' },
	paraLog: (r) => ({
		aluno: `${r.nome_aluno} (contrato ${r.contrato})`, turma_origem: r.nome_turma_origem, turma_destino: r.nome_turma_destino, data: dataBr(r.data), obs: r.obs,
	}),
	descricao: (r) => `${r.nome_aluno}: ${r.nome_turma_origem} → ${r.nome_turma_destino}`,
};
