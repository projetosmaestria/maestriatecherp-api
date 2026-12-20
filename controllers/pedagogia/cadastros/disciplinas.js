/*
 * Pedagogia > Disciplinas (tabela disciplina do banco da Pedagogia e a lista de aulas, tabela aula). Regras do desktop
 * (u_cadastrodisciplina.pas, u_dm_disciplina.pas, u_consultadisciplina.pas):
 *   - descrição obrigatória (até 100); sigla obrigatória (até 5) e sem repetir (ValidaUNQDisciplinaSigla; aqui sem
 *     diferenciar maiúsculas); valor da hora-aula de 0 a 999,99 (decimal(5,2));
 *   - situação gravada como texto 'True' (ativa) / 'False' (inativa); DATA_CADASTRO na inclusão e DATA_ALTERACAO na
 *     alteração;
 *   - ao menos uma aula; cada aula com nome (até 100) e duração maior que zero; a prioridade é a ordem da lista.
 * As aulas são gravadas no lugar (alteradas pelo código, incluídas ou removidas), e não apagadas e recriadas: os
 * conteúdos programáticos (aula_conteudo, tela Aulas / conteúdos do desktop) ficam ligados ao código da aula e saem
 * junto com ela (ON DELETE CASCADE).
 * Em uso (não exclui): cursos, contratos, pautas de chamada e avaliações; sem uso, as aulas e os conteúdos saem junto
 * (chaves com ON DELETE CASCADE). O código da disciplina no "SAXWeb" (integração antiga do desktop, botão "Obter
 * disciplinas", que fica só no desktop) aparece no formulário só com a integração ativa e é mantido quando não vem.
 */

const T = 'd';
const ATIVO = `IF(${T}.SITUACAO = 'False', 'N', 'S')`;
const data = (coluna) => `NULLIF(${T}.${coluna}, '0000-00-00')`;

const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');

// Contagens (o banco vem da requisição: funções)
const AULAS = (PED) => `(SELECT COUNT(*) FROM ${PED}.aula a WHERE a.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA)`;
const CARGA = (PED) => `(SELECT COALESCE(ROUND(SUM(TIME_TO_SEC(a.DURACAO)) / 60), 0) FROM ${PED}.aula a WHERE a.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA)`;
const CURSOS = (PED) => `(SELECT COUNT(DISTINCT cd.LIG_ID_CURSO) FROM ${PED}.curso_disciplina cd WHERE cd.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA)`;
const PACOTES = (PED) => `(SELECT COUNT(DISTINCT cd.LIG_ID_PACOTE) FROM ${PED}.curso_disciplina cd WHERE cd.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA AND cd.LIG_ID_PACOTE <> 0)`;
const SUBPACOTES = (PED) => `(SELECT COUNT(DISTINCT cd.LIG_ID_PACOTESUB) FROM ${PED}.curso_disciplina cd WHERE cd.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA AND cd.LIG_ID_PACOTESUB <> 0)`;
// Turmas dos cursos que têm a disciplina (como o "Turmas" da consulta do desktop)
const TURMAS = (PED) => `(SELECT COUNT(*) FROM ${PED}.turma t WHERE EXISTS (SELECT 1 FROM ${PED}.curso_disciplina cd
	WHERE cd.LIG_ID_CURSO = t.LIG_ID_CURSO AND cd.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA))`;
const CONTRATOS = (PED) => `(SELECT COUNT(*) FROM ${PED}.contrato_disciplina x WHERE x.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA)`;

// Campo do filtro avançado ligado aos cursos da disciplina (curso, pacote, sub-pacote): "é um destes" vale se algum
// dos escolhidos está entre os vínculos; o 0 do desktop ("sem pacote") não conta
const vinculo = (rotulo, coluna) => ({
	rotulo, grupo: 'Uso', tipo: 'lista',
	sql: `(SELECT GROUP_CONCAT(DISTINCT x.${coluna}) FROM ${banco()}.curso_disciplina x WHERE x.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA AND x.${coluna} <> 0)`,
	semValor: `NOT EXISTS (SELECT 1 FROM ${banco()}.curso_disciplina x WHERE x.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA AND x.${coluna} <> 0)`,
	emLista: (valores) => `EXISTS (SELECT 1 FROM ${banco()}.curso_disciplina x WHERE x.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA AND x.${coluna} IN (${valores}))`,
});

const usos = ({ PED }) => [
	{ nome: 'curso(s)', sql: `SELECT COUNT(DISTINCT LIG_ID_CURSO) qtd FROM ${PED}.curso_disciplina WHERE LIG_ID_DISCIPLINA = :codigo` },
	{ nome: 'contrato(s) de aluno', sql: `SELECT COUNT(*) qtd FROM ${PED}.contrato_disciplina WHERE LIG_ID_DISCIPLINA = :codigo` },
	{ nome: 'pauta(s) de chamada', sql: `SELECT COUNT(*) qtd FROM ${PED}.pauta WHERE LIG_ID_DISCIPLINA = :codigo` },
	{ nome: 'avaliação(ões) de turma', sql: `SELECT COUNT(*) qtd FROM ${PED}.avaliacoes WHERE LIG_ID_DISCIPLINA = :codigo` },
	{ nome: 'avaliação(ões) de aluno', sql: `SELECT COUNT(*) qtd FROM ${PED}.avaliacao WHERE LIG_ID_DISCIPLINA = :codigo` },
	{ nome: 'nota(s) de avaliação', sql: `SELECT COUNT(*) qtd FROM ${PED}.avaliacao_rel WHERE LIG_ID_DISCIPLINA = :codigo` },
];

const numeroDe = (v) => {
	if (v === null || v === undefined || String(v).trim() === '') return null;
	const t = String(v).trim();
	const n = typeof v === 'number' ? v : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
};
const inteiroDe = (v) => parseInt(v, 10) || 0;

/** Duração da aula: 'HH:MM' (ou 'HH:MM:SS') ou minutos -> minutos; null se inválida. */
function minutosDe(valor) {
	const t = String(valor ?? '').trim();
	if (/^\d{1,3}:\d{2}(:\d{2})?$/.test(t)) {
		const [h, m] = t.split(':').map(Number);
		return m < 60 ? h * 60 + m : null;
	}
	if (/^\d+$/.test(t)) return Number(t);
	return null;
}
const hhmm = (minutos) => `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;
const MAX_MINUTOS = 99 * 60 + 59;

const moeda = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

module.exports = {
	chave: 'disciplinas',
	tela: 'pedagogia_disciplinas',
	item: '1057',
	tabela: 'disciplina',
	pk: 'ID_DISCIPLINA',
	alias: T,
	nome: { singular: 'disciplina', plural: 'disciplinas', artigo: 'a' },
	datas: { cadastro: 'DATA_CADASTRO', alteracao: 'DATA_ALTERACAO' },
	semUso: 'desmarque-a e exclua as demais, ou inative a disciplina (ela continua nos cursos, contratos e pautas que já a usam)',
	minutosDe,

	select: ({ PED }) => `${T}.ID_DISCIPLINA codigo, ${T}.DESCRICAO descricao, ${T}.SIGLA sigla, ${T}.VALOR valor_hora, ${ATIVO} ativo,
		${T}.id_saxweb id_saxweb, ${data('DATA_CADASTRO')} data_cadastro, ${data('DATA_ALTERACAO')} data_alteracao,
		${AULAS(PED)} qtd_aulas, ${CARGA(PED)} carga_minutos, ${CURSOS(PED)} qtd_cursos`,
	busca: { textos: [`${T}.DESCRICAO`, `${T}.SIGLA`], codigos: [`${T}.ID_DISCIPLINA`] },
	filtros: {
		ativo: (v) => (v === 'S' ? [`${T}.SITUACAO <> 'False'`] : v === 'N' ? [`${T}.SITUACAO = 'False'`] : null),
		curso: (v) => (/^\d+$/.test(v) ? [`EXISTS (SELECT 1 FROM ${banco()}.curso_disciplina fc WHERE fc.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA AND fc.LIG_ID_CURSO = :filtro_curso)`, { filtro_curso: Number(v) }] : null),
	},
	ordenacoes: {
		codigo: `${T}.ID_DISCIPLINA`, descricao: `${T}.DESCRICAO`, sigla: `${T}.SIGLA`, valor_hora: `${T}.VALOR`, ativo: 'ativo',
		qtd_aulas: 'qtd_aulas', carga_minutos: 'carga_minutos', qtd_cursos: 'qtd_cursos',
		data_cadastro: `${T}.DATA_CADASTRO`, data_alteracao: `${T}.DATA_ALTERACAO`,
	},
	ordemPadrao: 'descricao',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.ID_DISCIPLINA` },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: `${T}.DESCRICAO` },
		sigla: { rotulo: 'Sigla', grupo: 'Identificação', tipo: 'texto', sql: `${T}.SIGLA` },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: ATIVO },
		valor_hora: { rotulo: 'Valor da hora-aula (R$)', grupo: 'Identificação', tipo: 'numero', sql: `${T}.VALOR` },
		get qtd_aulas() { return { rotulo: 'Número de aulas', grupo: 'Aulas', tipo: 'numero', sql: AULAS(banco()) }; },
		get carga_minutos() { return { rotulo: 'Carga horária (minutos)', grupo: 'Aulas', tipo: 'numero', sql: CARGA(banco()), ajuda: 'Soma da duração das aulas, em minutos (60 = 1 hora).' }; },
		get aula() {
			return {
				rotulo: 'Nome de uma aula', grupo: 'Aulas', tipo: 'texto',
				sql: `(SELECT GROUP_CONCAT(a.DESCRICAO SEPARATOR ' | ') FROM ${banco()}.aula a WHERE a.LIG_ID_DISCIPLINA = ${T}.ID_DISCIPLINA)`,
				ajuda: 'Procura no nome das aulas da disciplina (use "contém").',
			};
		},
		get qtd_cursos() { return { rotulo: 'Cursos com a disciplina', grupo: 'Uso', tipo: 'numero', sql: CURSOS(banco()) }; },
		get curso() { return vinculo('Curso com a disciplina', 'LIG_ID_CURSO'); },
		get pacote() { return vinculo('Pacote com a disciplina', 'LIG_ID_PACOTE'); },
		get sub_pacote() { return vinculo('Sub-pacote com a disciplina', 'LIG_ID_PACOTESUB'); },
		get qtd_turmas() { return { rotulo: 'Turmas dos cursos', grupo: 'Uso', tipo: 'numero', sql: TURMAS(banco()) }; },
		get qtd_contratos() { return { rotulo: 'Contratos de aluno', grupo: 'Uso', tipo: 'numero', sql: CONTRATOS(banco()) }; },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: data('DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Data de alteração', grupo: 'Datas', tipo: 'data', sql: data('DATA_ALTERACAO') },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Disciplina', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		sigla: { rotulo: 'Sigla', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'sigla', ordem: 'sigla' },
		valor_hora: { rotulo: 'Hora-aula (R$)', grupo: 'Identificação', tipo: 'moeda', padrao: true, dado: 'valor_hora', ordem: 'valor_hora' },
		qtd_aulas: { rotulo: 'Aulas', grupo: 'Aulas', tipo: 'numero', padrao: true, dado: 'qtd_aulas', ordem: 'qtd_aulas' },
		carga_minutos: { rotulo: 'Carga horária', grupo: 'Aulas', tipo: 'horas', padrao: true, dado: 'carga_minutos', ordem: 'carga_minutos' },
		qtd_cursos: { rotulo: 'Cursos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_cursos', ordem: 'qtd_cursos' },
		get qtd_pacotes() { return { rotulo: 'Pacotes', grupo: 'Uso', tipo: 'numero', sql: PACOTES(banco()) }; },
		get qtd_subpacotes() { return { rotulo: 'Sub-pacotes', grupo: 'Uso', tipo: 'numero', sql: SUBPACOTES(banco()) }; },
		get qtd_turmas() { return { rotulo: 'Turmas', grupo: 'Uso', tipo: 'numero', sql: TURMAS(banco()) }; },
		get qtd_contratos() { return { rotulo: 'Contratos', grupo: 'Uso', tipo: 'numero', sql: CONTRATOS(banco()) }; },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	}),
	atalhos: [
		{ nome: 'Fora de cursos', definicao: { op: 'E', itens: [{ campo: 'qtd_cursos', operador: 'igual', valor: 0 }] } },
		{ nome: 'Sem valor da hora-aula', definicao: { op: 'E', itens: [{ campo: 'valor_hora', operador: 'igual', valor: 0 }] } },
		{ nome: 'Inativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'igual', valor: 'N' }] } },
	],

	/** Listas da tela: cursos (filtro rápido) e se a integração "SAXWeb" antiga está ativa (campo do código). */
	async opcoes({ consultar, PED, PRI }) {
		const [cursos, integracao] = await Promise.all([
			consultar(`SELECT ID_CURSO valor, CONCAT(DESCRICAO, IF(SIGLA <> '', CONCAT(' (', SIGLA, ')'), '')) texto, IF(ATIVO = 'N', 'N', 'S') ativo
				FROM ${PED}.curso ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT COUNT(*) qtd FROM ${PRI}.empresas WHERE INTEGRASAXWEB = 'S'`).catch(() => [{ qtd: 0 }]),
		]);
		return { cursos, integracao_saxweb: Number(integracao[0] && integracao[0].qtd) > 0 };
	},
	async opcoesFiltro({ consultar, PED }) {
		const [cursos, pacotes, subpacotes] = await Promise.all([
			consultar(`SELECT ID_CURSO valor, CONCAT(DESCRICAO, IF(SIGLA <> '', CONCAT(' (', SIGLA, ')'), '')) texto FROM ${PED}.curso ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT ID_PACOTE valor, DESCRICAO texto FROM ${PED}.pacote WHERE ID_PACOTE <> 0 ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT s.ID_PACOTE_SUB valor, CONCAT(p.DESCRICAO, ' > ', s.DESCRICAO) texto FROM ${PED}.pacote_sub s JOIN ${PED}.pacote p ON p.ID_PACOTE = s.LIG_ID_PACOTE
				WHERE s.ID_PACOTE_SUB <> 0 ORDER BY p.DESCRICAO, s.DESCRICAO`).catch(() => []),
		]);
		const lista = (l) => l.map((x) => ({ valor: String(x.valor), texto: x.texto }));
		return { curso: lista(cursos), pacote: lista(pacotes), sub_pacote: lista(subpacotes) };
	},

	/** Aulas da disciplina (com a quantidade de conteúdos programáticos de cada uma) para o formulário e a prévia. */
	async detalhar(r, { consultar, PED }) {
		const aulas = await consultar(`SELECT a.ID_AULA codigo, a.DESCRICAO descricao, TIME_FORMAT(a.DURACAO, '%H:%i') duracao,
			ROUND(TIME_TO_SEC(a.DURACAO) / 60) minutos, a.PRIORIDADE prioridade,
			(SELECT COUNT(*) FROM ${PED}.aula_conteudo c WHERE c.LIG_ID_AULA = a.ID_AULA) qtd_conteudos
			FROM ${PED}.aula a WHERE a.LIG_ID_DISCIPLINA = :codigo ORDER BY a.PRIORIDADE, a.ID_AULA`, { codigo: r.codigo });
		r.aulas = aulas.map((a) => ({ ...a, minutos: Number(a.minutos) || 0, qtd_conteudos: Number(a.qtd_conteudos) || 0 }));
	},

	/** Prévia da listagem: aulas, cursos que usam a disciplina e as contagens de turmas, contratos e pautas. */
	async resumo(r, { consultar, PED }) {
		const [cursos, [contagens]] = await Promise.all([
			consultar(`SELECT cd.LIG_ID_CURSO codigo, IFNULL(c.DESCRICAO, '') descricao, IFNULL(c.SIGLA, '') sigla, IF(c.ATIVO = 'N', 'N', 'S') ativo,
				IF(cd.LIG_ID_PACOTE = 0, '', IFNULL(p.DESCRICAO, '')) nome_pacote, IF(cd.LIG_ID_PACOTESUB = 0, '', IFNULL(s.DESCRICAO, '')) nome_sub_pacote,
				cd.MEDIA media, cd.PERC_FREQUENCIA frequencia
				FROM ${PED}.curso_disciplina cd
				LEFT JOIN ${PED}.curso c ON c.ID_CURSO = cd.LIG_ID_CURSO
				LEFT JOIN ${PED}.pacote p ON p.ID_PACOTE = cd.LIG_ID_PACOTE
				LEFT JOIN ${PED}.pacote_sub s ON s.ID_PACOTE_SUB = cd.LIG_ID_PACOTESUB
				WHERE cd.LIG_ID_DISCIPLINA = :codigo ORDER BY c.DESCRICAO LIMIT 50`, { codigo: r.codigo }).catch(() => []),
			consultar(`SELECT
				(SELECT COUNT(*) FROM ${PED}.turma t WHERE EXISTS (SELECT 1 FROM ${PED}.curso_disciplina cd WHERE cd.LIG_ID_CURSO = t.LIG_ID_CURSO AND cd.LIG_ID_DISCIPLINA = :codigo)) qtd_turmas,
				(SELECT COUNT(*) FROM ${PED}.contrato_disciplina WHERE LIG_ID_DISCIPLINA = :codigo) qtd_contratos,
				(SELECT COUNT(*) FROM ${PED}.pauta WHERE LIG_ID_DISCIPLINA = :codigo) qtd_pautas`, { codigo: r.codigo }).catch(() => [{}]),
		]);
		const n = (x) => Number(x) || 0;
		return { ...r, cursos, qtd_turmas: n(contagens && contagens.qtd_turmas), qtd_contratos: n(contagens && contagens.qtd_contratos), qtd_pautas: n(contagens && contagens.qtd_pautas) };
	},

	async montar(body, { v, atual }) {
		const dados = {
			DESCRICAO: v.texto('descricao', 'a descrição da disciplina', { max: 100, obrigatorio: true }),
			SIGLA: v.texto('sigla', 'a sigla', { max: 5, obrigatorio: true }),
			SITUACAO: v.sn('ativo', 'S') === 'N' ? 'False' : 'True',
		};
		const valor = numeroDe(v.bruto('valor_hora'));
		if (valor !== null && (Number.isNaN(valor) || valor < 0 || valor > 999.99)) v.problema('O valor da hora-aula deve ser de R$ 0,00 a R$ 999,99');
		dados.VALOR = valor === null || Number.isNaN(valor) ? 0 : Math.round(valor * 100) / 100;
		// Código no "SAXWeb" (integração antiga): só quando a tela manda (campo visível com a integração ativa)
		if (body.id_saxweb !== undefined) {
			const id = v.bruto('id_saxweb');
			if (id !== '' && !/^\d{1,9}$/.test(id)) v.problema('O código no SAXWeb deve ser um número inteiro');
			dados.id_saxweb = id === '' ? null : Number(id);
		}

		// ---- aulas (a prioridade é a ordem da lista; na alteração, o código liga a linha à aula gravada) ----
		const existentes = new Set(((atual && atual.aulas) || []).map((a) => Number(a.codigo)));
		const pedidas = v.lista('aulas');
		const aulas = [];
		if (!pedidas.length) v.problema('Inclua ao menos uma aula');
		const usados = new Set();
		pedidas.forEach((a, i) => {
			const linha = `Aula ${i + 1}`;
			const descricao = String((a && a.descricao) ?? '').trim();
			const minutos = minutosDe(a && a.duracao);
			if (!descricao) v.problema(`${linha}: informe o nome da aula`);
			else if (descricao.length > 100) v.problema(`${linha}: o nome deve ter até 100 caracteres`);
			if (minutos === null || minutos <= 0) v.problema(`${linha}${descricao ? ` (${descricao})` : ''}: informe a duração (horas:minutos), maior que zero`);
			else if (minutos > MAX_MINUTOS) v.problema(`${linha}${descricao ? ` (${descricao})` : ''}: a duração vai até 99:59`);
			// Inclusão (ou duplicação): toda aula é nova; alteração: código de outra disciplina vira erro
			let codigo = atual ? inteiroDe(a && a.codigo) : 0;
			if (codigo && !existentes.has(codigo)) {
				v.problema(`${linha}: a aula de código ${codigo} não é desta disciplina`);
				codigo = 0;
			}
			if (codigo && usados.has(codigo)) {
				v.problema(`${linha}: a aula de código ${codigo} aparece duas vezes na lista`);
				codigo = 0;
			}
			if (codigo) usados.add(codigo);
			aulas.push({ codigo, descricao: descricao.slice(0, 100), minutos: minutos || 0, prioridade: i + 1 });
		});
		return { dados, listas: { aulas } };
	},
	unico: [{ colunas: ['SIGLA'], mensagem: 'A sigla informada já é usada em outra disciplina' }],

	/** Grava as aulas no lugar: altera as que vieram com código, inclui as novas e remove as que saíram da lista. */
	async gravarListas(codigo, { aulas }, { executar, PED }, { novo, atual } = {}) {
		const manter = new Set(aulas.filter((a) => a.codigo).map((a) => a.codigo));
		const sair = novo ? [] : ((atual && atual.aulas) || []).map((a) => Number(a.codigo)).filter((id) => !manter.has(id));
		if (sair.length) await executar(`DELETE FROM ${PED}.aula WHERE LIG_ID_DISCIPLINA = :codigo AND ID_AULA IN (:sair)`, { codigo, sair });
		for (const a of aulas) {
			const valores = { codigo, id: a.codigo, descricao: a.descricao, duracao: `${hhmm(a.minutos)}:00`, prioridade: a.prioridade };
			if (a.codigo) {
				await executar(`UPDATE ${PED}.aula SET DESCRICAO = :descricao, DURACAO = :duracao, PRIORIDADE = :prioridade,
					DATA_ALTERACAO = IF(DESCRICAO <> :descricao OR DURACAO <> :duracao OR PRIORIDADE <> :prioridade, CURDATE(), DATA_ALTERACAO)
					WHERE ID_AULA = :id AND LIG_ID_DISCIPLINA = :codigo`, valores);
			} else {
				await executar(`INSERT INTO ${PED}.aula (LIG_ID_DISCIPLINA, DESCRICAO, DURACAO, PRIORIDADE, DATA_CADASTRO)
					VALUES (:codigo, :descricao, :duracao, :prioridade, CURDATE())`, valores);
			}
		}
	},

	usos,
	rotulos: { descricao: 'Descrição', sigla: 'Sigla', valor_hora: 'Valor da hora-aula', ativo: 'Situação', id_saxweb: 'Código no SAXWeb', aulas: 'Aulas' },
	paraLog: (r) => ({
		descricao: r.descricao, sigla: r.sigla, valor_hora: moeda(r.valor_hora), ativo: r.ativo === 'N' ? 'Inativa' : 'Ativa',
		id_saxweb: r.id_saxweb ? String(r.id_saxweb) : '',
		aulas: (r.aulas || []).map((a) => `${a.prioridade}. ${a.descricao} (${a.duracao})`).join('; '),
	}),
	descricao: (r) => `${r.descricao}${r.sigla ? ` (${r.sigla})` : ''}`,
};
