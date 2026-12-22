/*
 * Pedagogia > Turmas > Avaliações: avaliações das turmas (tabela avaliacoes) com as notas dos alunos
 * (avaliacoes_notas), no banco da Pedagogia. Desktop: PEDAGOGICO/forms_consulta/u_consultaavaliacao.pas,
 * forms_filtro/u_filtro_nota.pas, forms_cadastro/u_cadastroavaliacao.pas e data_module/u_dm_avaliacoes.pas, com as
 * decisões de 21/12/2026:
 *   - uma avaliação de cada tipo por turma e disciplina (o tipo é um status marcado como "Pedagógico: tipo de
 *     avaliação"); peso maior que 0 e soma dos pesos da disciplina na turma até 10; nota de 0 a 10 com uma casa;
 *   - nota em branco = sem nota (o desktop gravava 0 para todos): a linha não é gravada e o aluno fica pendente;
 *   - os alunos são os contratos ativos da turma (contrato_turma); ao alterar, os que entraram depois aparecem e as
 *     notas de quem saiu da turma continuam;
 *   - alterar muda peso, data, observação e notas (turma, disciplina e tipo ficam);
 *   - a data é a da avaliação (coluna DATA_AVALIACAO do script_pedagogia_avaliacoes.sql) e vai também para cada nota,
 *     que é onde o desktop a lê; base sem a coluna: a data vem das notas;
 *   - só as turmas das empresas liberadas ao usuário (Liberação de filial), pela empresa da turma.
 * Permissão 1061 - Avaliações (.01 Consultar, .02 Lançar, .03 Alterar notas, .04 Excluir, .05 Relatórios).
 */

const filiais = require('../../../utils/filiais_usuario');
const turmas = require('./turmas');

const A = 'a';
const banco = () => require('../../../utils/banco_empresa').banco('pedagogico');
const NOME_EMPRESA = (e) => `COALESCE(NULLIF(TRIM(${e}.DESCRICAO_MULTIEMPRESA), ''), NULLIF(TRIM(${e}.NOME_FANTASIA), ''), ${e}.RAZAO_SOCIAL)`;
const EMPRESA = () => turmas.EMPRESA(banco(), 't');

// A coluna DATA_AVALIACAO vem do script_pedagogia_avaliacoes.sql; sem ela, a data é a das notas
const comData = new Map();
const temData = () => comData.get(String(banco())) === true;
const DATA = () => `COALESCE(${temData() ? `${A}.DATA_AVALIACAO, ` : ''}(SELECT MAX(NULLIF(nd.DATA_AVALIACAO, '0000-00-00')) FROM ${banco()}.avaliacoes_notas nd WHERE nd.LIG_ID_AVALIACAO = ${A}.ID_AVALIACAO), NULLIF(${A}.DATA_CADASTRO, '0000-00-00'))`;

// Contagens da avaliação (alunos ativos da turma, notas lançadas, pendentes e estatísticas das notas)
const ALUNOS = () => `(SELECT COUNT(*) FROM ${banco()}.contrato_turma ct WHERE ct.LIG_ID_TURMA_ORIGEM = ${A}.LIG_ID_TURMA AND ct.SITUACAO = 'True')`;
const NOTAS = () => `(SELECT COUNT(*) FROM ${banco()}.avaliacoes_notas n WHERE n.LIG_ID_AVALIACAO = ${A}.ID_AVALIACAO)`;
const PENDENTES = () => `(SELECT COUNT(*) FROM ${banco()}.contrato_turma ct WHERE ct.LIG_ID_TURMA_ORIGEM = ${A}.LIG_ID_TURMA AND ct.SITUACAO = 'True'
	AND NOT EXISTS (SELECT 1 FROM ${banco()}.avaliacoes_notas n WHERE n.LIG_ID_AVALIACAO = ${A}.ID_AVALIACAO AND n.LIG_ID_CONTRATO = ct.LIG_ID_CONTRATO))`;
const ESTATISTICA = (f) => `(SELECT ${f}(n.NOTA) FROM ${banco()}.avaliacoes_notas n WHERE n.LIG_ID_AVALIACAO = ${A}.ID_AVALIACAO)`;
const SOMA_PESOS = () => `(SELECT SUM(a2.PESO) FROM ${banco()}.avaliacoes a2 WHERE a2.LIG_ID_TURMA = ${A}.LIG_ID_TURMA AND a2.LIG_ID_DISCIPLINA = ${A}.LIG_ID_DISCIPLINA)`;

const listaEmpresas = (consultar, PRI, cond) => consultar(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', ${NOME_EMPRESA('e')}) texto
	FROM ${PRI}.empresas e WHERE 1 = 1 ${cond} ORDER BY e.FILIAL`);

const numeroBr = (v) => (v === null || v === undefined ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 }));
const dataBr = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('/') : '');
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Texto da nota como o usuário digitou ("8,5", "8.5", "10") -> número ou null (em branco). NaN = inválida. */
function lerNota(valor) {
	const t = valor === null || valor === undefined ? '' : String(valor).trim();
	if (t === '') return null;
	const n = Number(t.replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
}

/** Turma liberada ao usuário, com o curso (o curso da avaliação é o da turma). */
async function turmaLiberada(consultar, PED, req, codigo) {
	const empresa = turmas.EMPRESA(PED, 't');
	const [t] = await consultar(`SELECT t.ID_TURMA codigo, t.DESCRICAO descricao, t.LIG_ID_CURSO curso, ${empresa} empresa
		FROM ${PED}.turma t WHERE t.ID_TURMA = :codigo ${await filiais.condicao(req, empresa)}`, { codigo });
	return t || null;
}

/** Alunos ativos da turma e os que já têm nota na avaliação (com a situação na turma). */
async function alunosDaAvaliacao({ consultar, PED, PRI, PUB }, turma, avaliacao = 0) {
	return consultar(`SELECT x.contrato, o.CLIENTE aluno, IFNULL(c.NOME, '') nome, IFNULL(TRIM(st.DESCRICAO), '') status_contrato, IFNULL(st.COR, 0) cor_status,
		IFNULL((SELECT CASE WHEN ct.SITUACAO = 'True' THEN 'ATIVO' WHEN ct.LIG_ID_TURMA_DESTINO IS NOT NULL AND ct.LIG_ID_TURMA_DESTINO <> 0 THEN 'TRANSFERIDO' ELSE 'REMOVIDO' END
			FROM ${PED}.contrato_turma ct WHERE ct.LIG_ID_CONTRATO = x.contrato AND ct.LIG_ID_TURMA_ORIGEM = :turma ORDER BY ct.ID_CONTROLE DESC LIMIT 1), 'FORA') situacao_na_turma,
		n.NOTA nota
		FROM (SELECT ct.LIG_ID_CONTRATO contrato FROM ${PED}.contrato_turma ct WHERE ct.LIG_ID_TURMA_ORIGEM = :turma AND ct.SITUACAO = 'True'
			UNION SELECT nx.LIG_ID_CONTRATO FROM ${PED}.avaliacoes_notas nx WHERE nx.LIG_ID_AVALIACAO = :avaliacao) x
		LEFT JOIN ${PED}.avaliacoes_notas n ON n.LIG_ID_AVALIACAO = :avaliacao AND n.LIG_ID_CONTRATO = x.contrato
		LEFT JOIN ${PRI}.cad_orca o ON o.CODIGO = x.contrato
		LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = o.CLIENTE
		LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = o.STATUS
		ORDER BY c.NOME, x.contrato`, { turma, avaliacao });
}

module.exports = {
	chave: 'avaliacoes',
	tela: 'pedagogia_avaliacoes',
	item: '1061',
	tabela: 'avaliacoes',
	pk: 'ID_AVALIACAO',
	alias: A,
	nome: { singular: 'avaliação', plural: 'avaliações', artigo: 'a' },
	datas: { cadastro: 'DATA_CADASTRO', alteracao: 'DATA_ALTERACAO' },
	EMPRESA,
	turmaLiberada,
	alunosDaAvaliacao,
	lerNota,

	async preparar(c) {
		await turmas.preparar(c);
		if (comData.has(String(c.PED))) return;
		const linhas = await c.consultar(`SHOW COLUMNS FROM ${c.PED}.avaliacoes LIKE 'DATA_AVALIACAO'`);
		comData.set(String(c.PED), linhas.length > 0);
	},

	joins: ({ PED, PRI, PUB }) => `JOIN ${PED}.turma t ON t.ID_TURMA = ${A}.LIG_ID_TURMA
		LEFT JOIN ${PED}.curso c ON c.ID_CURSO = ${A}.LIG_ID_CURSO
		LEFT JOIN ${PED}.disciplina d ON d.ID_DISCIPLINA = ${A}.LIG_ID_DISCIPLINA
		LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = ${A}.LIG_ID_TIPOAVALIACAO
		LEFT JOIN ${PRI}.empresas te ON te.FILIAL = ${EMPRESA()}`,
	restricao: (req) => filiais.condicao(req, EMPRESA()),

	select: () => `${A}.ID_AVALIACAO codigo, ${A}.LIG_ID_TURMA turma, t.DESCRICAO nome_turma, ${A}.LIG_ID_CURSO curso, IFNULL(c.DESCRICAO, '') nome_curso,
		IFNULL(c.SIGLA, '') sigla_curso, ${A}.LIG_ID_DISCIPLINA disciplina, IFNULL(d.DESCRICAO, '') nome_disciplina,
		${A}.LIG_ID_TIPOAVALIACAO tipo, IFNULL(TRIM(st.DESCRICAO), '') nome_tipo, ${A}.PESO peso,
		DATE_FORMAT(${DATA()}, '%Y-%m-%d') data, IFNULL(${A}.OBS, '') obs,
		${ALUNOS()} qtd_alunos, ${NOTAS()} qtd_notas, ${PENDENTES()} pendentes,
		ROUND(${ESTATISTICA('AVG')}, 2) media_turma, ${ESTATISTICA('MIN')} menor_nota, ${ESTATISTICA('MAX')} maior_nota, ${SOMA_PESOS()} soma_pesos,
		${EMPRESA()} empresa, IFNULL(${NOME_EMPRESA('te')}, '') nome_empresa,
		DATE_FORMAT(NULLIF(${A}.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d') data_cadastro, DATE_FORMAT(NULLIF(${A}.DATA_ALTERACAO, '0000-00-00'), '%Y-%m-%d') data_alteracao`,
	busca: { textos: ['t.DESCRICAO', 'c.DESCRICAO', 'd.DESCRICAO', 'st.DESCRICAO', `${A}.OBS`], codigos: [`${A}.ID_AVALIACAO`, `${A}.LIG_ID_TURMA`] },
	filtros: {
		empresa: (v) => (/^\d+$/.test(v) ? [`${EMPRESA()} = :filtro_empresa`, { filtro_empresa: Number(v) }] : null),
		curso: (v) => (/^\d+$/.test(v) ? [`${A}.LIG_ID_CURSO = :filtro_curso`, { filtro_curso: Number(v) }] : null),
		turma: (v) => (/^\d+$/.test(v) ? [`${A}.LIG_ID_TURMA = :filtro_turma`, { filtro_turma: Number(v) }] : null),
		disciplina: (v) => (/^\d+$/.test(v) ? [`${A}.LIG_ID_DISCIPLINA = :filtro_disciplina`, { filtro_disciplina: Number(v) }] : null),
		tipo: (v) => (/^\d+$/.test(v) ? [`${A}.LIG_ID_TIPOAVALIACAO = :filtro_tipo`, { filtro_tipo: Number(v) }] : null),
		pendentes: (v) => (v === 'S' ? [`${PENDENTES()} > 0`, {}] : v === 'N' ? [`${PENDENTES()} = 0`, {}] : null),
		data_de: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? [`${DATA()} >= :filtro_data_de`, { filtro_data_de: v }] : null),
		data_ate: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? [`${DATA()} <= :filtro_data_ate`, { filtro_data_ate: v }] : null),
	},
	get ordenacoes() {
		return {
			codigo: `${A}.ID_AVALIACAO`, data: DATA(), data_desc: `DATEDIFF('2100-01-01', ${DATA()})`, nome_turma: 't.DESCRICAO', nome_curso: 'nome_curso',
			nome_disciplina: 'nome_disciplina', nome_tipo: 'nome_tipo', peso: `${A}.PESO`, qtd_notas: 'qtd_notas', pendentes: 'pendentes',
			media_turma: 'media_turma', soma_pesos: 'soma_pesos', nome_empresa: 'nome_empresa', data_cadastro: `${A}.DATA_CADASTRO`,
		};
	},
	ordemPadrao: 'data_desc',

	campos: () => ({
		codigo: { rotulo: 'Número da avaliação', grupo: 'Avaliação', tipo: 'numero', sql: `${A}.ID_AVALIACAO` },
		tipo: { rotulo: 'Tipo de avaliação', grupo: 'Avaliação', tipo: 'lista', sql: `${A}.LIG_ID_TIPOAVALIACAO` },
		peso: { rotulo: 'Peso', grupo: 'Avaliação', tipo: 'numero', sql: `${A}.PESO` },
		get data() { return { rotulo: 'Data da avaliação', grupo: 'Avaliação', tipo: 'data', sql: `DATE_FORMAT(${DATA()}, '%Y-%m-%d')` }; },
		obs: { rotulo: 'Observação', grupo: 'Avaliação', tipo: 'texto', sql: `IFNULL(${A}.OBS, '')` },
		get com_pendentes() { return { rotulo: 'Tem aluno sem nota', grupo: 'Notas', tipo: 'sn', sql: `IF(${PENDENTES()} > 0, 'S', 'N')` }; },
		get pendentes() { return { rotulo: 'Alunos sem nota', grupo: 'Notas', tipo: 'numero', sql: PENDENTES() }; },
		get qtd_notas() { return { rotulo: 'Notas lançadas', grupo: 'Notas', tipo: 'numero', sql: NOTAS() }; },
		get media_turma() { return { rotulo: 'Média da turma na avaliação', grupo: 'Notas', tipo: 'numero', sql: `ROUND(${ESTATISTICA('AVG')}, 2)` }; },
		get menor_nota() { return { rotulo: 'Menor nota', grupo: 'Notas', tipo: 'numero', sql: ESTATISTICA('MIN') }; },
		get soma_pesos() { return { rotulo: 'Soma dos pesos da disciplina', grupo: 'Notas', tipo: 'numero', sql: SOMA_PESOS() }; },
		get empresa() { return { rotulo: 'Empresa', grupo: 'Turma', tipo: 'lista', sql: EMPRESA() }; },
		curso: { rotulo: 'Curso', grupo: 'Turma', tipo: 'lista', sql: `${A}.LIG_ID_CURSO` },
		turma: { rotulo: 'Turma', grupo: 'Turma', tipo: 'lista', sql: `${A}.LIG_ID_TURMA` },
		disciplina: { rotulo: 'Disciplina', grupo: 'Turma', tipo: 'lista', sql: `${A}.LIG_ID_DISCIPLINA` },
		data_cadastro: { rotulo: 'Lançada em', grupo: 'Avaliação', tipo: 'data', sql: `DATE_FORMAT(NULLIF(${A}.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d')` },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Nº', grupo: 'Avaliação', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		data: { rotulo: 'Data', grupo: 'Avaliação', tipo: 'data', fixa: true, padrao: true, dado: 'data', ordem: 'data' },
		nome_tipo: { rotulo: 'Avaliação', grupo: 'Avaliação', tipo: 'avaliacao_titulo', fixa: true, padrao: true, dado: 'nome_tipo', ordem: 'nome_tipo' },
		nome_turma: { rotulo: 'Turma', grupo: 'Turma', tipo: 'avaliacao_turma', padrao: true, dado: 'nome_turma', ordem: 'nome_turma' },
		peso: { rotulo: 'Peso', grupo: 'Avaliação', tipo: 'avaliacao_peso', padrao: true, dado: 'peso', ordem: 'peso' },
		qtd_notas: { rotulo: 'Notas', grupo: 'Notas', tipo: 'avaliacao_notas', padrao: true, dado: 'qtd_notas', ordem: 'pendentes' },
		media_turma: { rotulo: 'Média', grupo: 'Notas', tipo: 'avaliacao_media', padrao: true, dado: 'media_turma', ordem: 'media_turma' },
		nome_curso: { rotulo: 'Curso', grupo: 'Turma', tipo: 'texto', dado: 'nome_curso', ordem: 'nome_curso' },
		nome_disciplina: { rotulo: 'Disciplina', grupo: 'Turma', tipo: 'texto', dado: 'nome_disciplina', ordem: 'nome_disciplina' },
		soma_pesos: { rotulo: 'Pesos da disciplina', grupo: 'Notas', tipo: 'avaliacao_soma', dado: 'soma_pesos', ordem: 'soma_pesos' },
		nome_empresa: { rotulo: 'Empresa', grupo: 'Turma', tipo: 'texto', dado: 'nome_empresa', ordem: 'nome_empresa' },
		obs: { rotulo: 'Observação', grupo: 'Avaliação', tipo: 'texto', dado: 'obs' },
		data_cadastro: { rotulo: 'Lançada em', grupo: 'Avaliação', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	}),
	atalhos: [
		{ nome: 'Com alunos sem nota', definicao: { op: 'E', itens: [{ campo: 'com_pendentes', operador: 'sim' }] } },
		{ nome: 'Média da turma abaixo de 6', definicao: { op: 'E', itens: [{ campo: 'media_turma', operador: 'menor', valor: 6 }] } },
	],

	/** Listas da tela: empresas liberadas, cursos, turmas (das empresas liberadas), disciplinas e tipos de avaliação. */
	async opcoes({ consultar, PED, PRI, PUB }, req) {
		await turmas.preparar({ consultar, PED });
		const empresaTurma = turmas.EMPRESA(PED, 't');
		const [empresas, cursos, listaTurmas, disciplinas, tipos, cursoDisciplinas] = await Promise.all([
			listaEmpresas(consultar, PRI, await filiais.condicao(req, 'e.FILIAL')),
			consultar(`SELECT ID_CURSO valor, DESCRICAO texto FROM ${PED}.curso ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT t.ID_TURMA valor, t.DESCRICAO texto, t.LIG_ID_CURSO curso, ${empresaTurma} empresa,
				IF(t.DATA_TERMINO IS NOT NULL AND t.DATA_TERMINO <> '0000-00-00' AND t.DATA_TERMINO < CURDATE(), 'S', 'N') encerrada
				FROM ${PED}.turma t WHERE 1 = 1 ${await filiais.condicao(req, empresaTurma)} ORDER BY t.DESCRICAO`).catch(() => []),
			consultar(`SELECT d.ID_DISCIPLINA valor, d.DESCRICAO texto FROM ${PED}.disciplina d ORDER BY d.DESCRICAO`).catch(() => []),
			consultar(`SELECT s.CODIGO valor, TRIM(s.DESCRICAO) texto, IF(s.SITUACAO = 'False', 'N', 'S') ativo FROM ${PUB}.cad_status s
				WHERE s.MOSTRAR_AVALIACAO = 'True' OR s.CODIGO IN (SELECT DISTINCT LIG_ID_TIPOAVALIACAO FROM ${PED}.avaliacoes) ORDER BY s.DESCRICAO`).catch(() => []),
			consultar(`SELECT DISTINCT cd.LIG_ID_CURSO curso, cd.LIG_ID_DISCIPLINA disciplina FROM ${PED}.curso_disciplina cd`).catch(() => []),
		]);
		// Disciplinas de cada curso (o formulário só oferece as do curso da turma)
		const porCurso = {};
		for (const l of cursoDisciplinas) (porCurso[l.curso] = porCurso[l.curso] || []).push(Number(l.disciplina));
		return { empresas, cursos, turmas: listaTurmas, disciplinas, tipos, disciplinas_curso: porCurso };
	},
	async opcoesFiltro(c, req) {
		const o = await module.exports.opcoes(c, req);
		const lista = (l) => l.map((x) => ({ valor: String(x.valor), texto: x.texto }));
		return { empresa: lista(o.empresas), curso: lista(o.cursos), turma: lista(o.turmas), disciplina: lista(o.disciplinas), tipo: lista(o.tipos) };
	},

	/** Registro completo: os campos e os alunos (ativos da turma e os que têm nota) com a nota de cada um. */
	async detalhar(r, ctx) {
		['turma', 'curso', 'disciplina', 'tipo', 'qtd_alunos', 'qtd_notas', 'pendentes', 'empresa'].forEach((k) => { r[k] = r[k] === null ? null : Number(r[k]) || 0; });
		['peso', 'media_turma', 'menor_nota', 'maior_nota', 'soma_pesos'].forEach((k) => { r[k] = r[k] === null ? null : Number(r[k]); });
		const alunos = await alunosDaAvaliacao(ctx, r.turma, Number(r.codigo));
		r.alunos = alunos.map((a) => ({
			contrato: Number(a.contrato), aluno: Number(a.aluno) || 0, nome: a.nome, status_contrato: a.status_contrato, cor_status: Number(a.cor_status) || 0,
			situacao_na_turma: a.situacao_na_turma, nota: a.nota === null ? null : Number(a.nota),
		}));
	},

	/**
	 * Gravação: { turma, disciplina, tipo, peso, data, obs, notas: [{ contrato, nota }] } (nota em branco = sem nota).
	 * Ao alterar, turma, disciplina e tipo ficam os da avaliação.
	 */
	async montar(body, { v, consultar, PED, PRI, PUB, atual, req }) {
		const novo = !atual;
		let turma = null;
		let disciplina = 0;
		let tipo = 0;
		if (novo) {
			const codTurma = v.inteiro('turma', 'a turma', { obrigatorio: true });
			disciplina = v.inteiro('disciplina', 'a disciplina', { obrigatorio: true });
			tipo = v.inteiro('tipo', 'o tipo de avaliação', { obrigatorio: true });
			if (codTurma) {
				turma = await turmaLiberada(consultar, PED, req, codTurma);
				if (!turma) v.problema('Turma não encontrada nas empresas liberadas para você');
			}
			if (turma && disciplina) {
				const [ok] = await consultar(`SELECT 1 x FROM ${PED}.curso_disciplina WHERE LIG_ID_CURSO = :curso AND LIG_ID_DISCIPLINA = :disciplina LIMIT 1`, { curso: turma.curso, disciplina });
				if (!ok) v.problema('A disciplina não faz parte do curso da turma');
			}
			if (tipo) {
				const [st] = await consultar(`SELECT MOSTRAR_AVALIACAO mostrar, SITUACAO situacao FROM ${PUB}.cad_status WHERE CODIGO = :tipo`, { tipo });
				if (!st || st.mostrar !== 'True') v.problema('Escolha um tipo de avaliação (status marcado como "Pedagógico: tipo de avaliação" em Vendas > Status)');
				else if (st.situacao === 'False') v.problema('O tipo de avaliação escolhido está inativo');
			}
		} else {
			turma = { codigo: atual.turma, curso: atual.curso };
			disciplina = atual.disciplina;
			tipo = atual.tipo;
		}

		const pesoTexto = v.bruto('peso');
		const peso = Number(pesoTexto.replace(',', '.'));
		if (!pesoTexto) v.problema('Informe o peso');
		else if (!Number.isFinite(peso) || peso <= 0 || peso > 10) v.problema('O peso deve ser maior que 0 e no máximo 10');
		else if (Math.round(peso * 100) !== peso * 100) v.problema('O peso aceita até duas casas decimais');
		else if (turma && disciplina) {
			const [{ soma }] = await consultar(`SELECT COALESCE(SUM(PESO), 0) soma FROM ${PED}.avaliacoes WHERE LIG_ID_TURMA = :turma AND LIG_ID_DISCIPLINA = :disciplina AND ID_AVALIACAO <> :codigo`,
				{ turma: turma.codigo, disciplina, codigo: atual ? Number(atual.codigo) : 0 });
			const resto = Math.round((10 - Number(soma)) * 100) / 100;
			if (peso > resto + 1e-9 && resto <= 0) v.problema(`As avaliações da disciplina nesta turma já somam peso ${numeroBr(soma)}: não sobra peso para outra (o máximo é 10). Diminua o peso de uma delas antes`);
			else if (peso > resto + 1e-9) v.problema(`A soma dos pesos das avaliações da disciplina nesta turma não pode passar de 10: as outras já somam ${numeroBr(soma)}, então este peso pode ser até ${numeroBr(Math.max(resto, 0))}`);
		}

		const data = v.bruto('data');
		if (!data) v.problema('Informe a data da avaliação');
		else if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(Date.parse(`${data}T00:00:00`))) v.problema('Data da avaliação inválida');
		const obs = v.texto('obs', 'a observação', { max: 100 });

		// Notas: contratos da turma (ativos) ou que já têm nota nesta avaliação
		const permitidos = new Map();
		if (turma) {
			for (const a of await alunosDaAvaliacao({ consultar, PED, PRI, PUB }, turma.codigo, atual ? Number(atual.codigo) : 0)) {
				permitidos.set(Number(a.contrato), a);
			}
		}
		const notas = [];
		const invalidas = [];
		for (const item of v.lista('notas')) {
			const contrato = parseInt(item && item.contrato, 10) || 0;
			const aluno = permitidos.get(contrato);
			if (!aluno) {
				invalidas.push(`Contrato ${contrato || '?'}: não está nesta turma`);
				continue;
			}
			const nota = lerNota(item.nota);
			if (Number.isNaN(nota) || (nota !== null && (nota < 0 || nota > 10))) invalidas.push(`${aluno.nome || `Contrato ${contrato}`}: a nota deve ser de 0 a 10`);
			else if (nota !== null && Math.round(nota * 10) !== nota * 10) invalidas.push(`${aluno.nome || `Contrato ${contrato}`}: use uma casa decimal (ex.: 8,5)`);
			else notas.push({ contrato, aluno: Number(aluno.aluno) || 0, nota });
		}
		invalidas.forEach((t) => v.problema(t));
		if (turma && !permitidos.size && novo) v.problema('A turma não tem alunos ativos para lançar notas');

		const dados = {
			LIG_ID_CURSO: turma ? Number(turma.curso) || 0 : 0, LIG_ID_TURMA: turma ? Number(turma.codigo) : 0, LIG_ID_DISCIPLINA: disciplina,
			LIG_ID_TIPOAVALIACAO: tipo, PESO: Number.isFinite(peso) ? peso : 0, OBS: obs,
		};
		if (temData()) dados.DATA_AVALIACAO = data || null;
		if (!novo) {
			['LIG_ID_CURSO', 'LIG_ID_TURMA', 'LIG_ID_DISCIPLINA', 'LIG_ID_TIPOAVALIACAO'].forEach((c) => delete dados[c]);
		}
		return { dados, listas: { notas, data, tipo } };
	},
	unico: [{ colunas: ['LIG_ID_TURMA', 'LIG_ID_DISCIPLINA', 'LIG_ID_TIPOAVALIACAO'], mensagem: 'Esta turma já tem uma avaliação deste tipo na disciplina: altere as notas dela' }],

	/** Notas: grava as informadas, apaga as que ficaram em branco e leva a data da avaliação para todas. */
	async gravarListas(codigo, { notas, data, tipo }, { consultar, executar, PED }, { atual }) {
		const tipoAvaliacao = tipo || (atual && atual.tipo) || 0;
		const existentes = new Map((await consultar(`SELECT ID id, LIG_ID_CONTRATO contrato FROM ${PED}.avaliacoes_notas WHERE LIG_ID_AVALIACAO = :codigo`, { codigo }))
			.map((n) => [Number(n.contrato), Number(n.id)]));
		for (const n of notas) {
			const id = existentes.get(n.contrato);
			if (n.nota === null) {
				if (id) await executar(`DELETE FROM ${PED}.avaliacoes_notas WHERE ID = :id`, { id });
			} else if (id) {
				await executar(`UPDATE ${PED}.avaliacoes_notas SET NOTA = :nota, LIG_ID_ALUNO = :aluno, DATA_AVALIACAO = :data, DATA_ALTERACAO = :hoje WHERE ID = :id`,
					{ id, nota: n.nota, aluno: n.aluno || null, data, hoje: hoje() });
			} else {
				await executar(`INSERT INTO ${PED}.avaliacoes_notas (LIG_ID_AVALIACAO, LIG_ID_ALUNO, LIG_ID_CONTRATO, LIG_ID_TIPOAVALIACAO, NOTA, DATA_AVALIACAO, DATA_ALTERACAO)
					VALUES (:codigo, :aluno, :contrato, :tipo, :nota, :data, :hoje)`, { codigo, aluno: n.aluno || null, contrato: n.contrato, tipo: tipoAvaliacao || null, nota: n.nota, data, hoje: hoje() });
			}
		}
		// A data é a mesma para todas as notas (o desktop lê a data em cada nota)
		await executar(`UPDATE ${PED}.avaliacoes_notas SET DATA_AVALIACAO = :data WHERE LIG_ID_AVALIACAO = :codigo AND DATA_AVALIACAO <> :data`, { codigo, data });
	},
	async excluirFilhos(lista, { executar, PED }) {
		await executar(`DELETE FROM ${PED}.avaliacoes_notas WHERE LIG_ID_AVALIACAO IN (:lista)`, { lista });
	},

	/** Prévia: a avaliação, as notas de cada aluno e as outras avaliações da disciplina na turma (soma dos pesos). */
	async resumo(r, { consultar, PED, PUB }) {
		const outras = await consultar(`SELECT a.ID_AVALIACAO codigo, IFNULL(TRIM(st.DESCRICAO), '') nome_tipo, a.PESO peso
			FROM ${PED}.avaliacoes a LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = a.LIG_ID_TIPOAVALIACAO
			WHERE a.LIG_ID_TURMA = :turma AND a.LIG_ID_DISCIPLINA = :disciplina ORDER BY a.ID_AVALIACAO`, { turma: r.turma, disciplina: r.disciplina });
		return { ...r, avaliacoes_disciplina: outras.map((o) => ({ codigo: Number(o.codigo), nome_tipo: o.nome_tipo, peso: Number(o.peso), atual: Number(o.codigo) === Number(r.codigo) })) };
	},

	usos: () => [],
	semUso: '',
	rotulos: { tipo: 'Tipo de avaliação', turma: 'Turma', disciplina: 'Disciplina', peso: 'Peso', data: 'Data da avaliação', obs: 'Observação' },
	/** Log: os campos com os nomes e uma linha por aluno com a nota ("Nota de <aluno> (contrato N)"). */
	paraLog: (r) => {
		const log = {
			tipo: r.nome_tipo, turma: r.nome_turma, disciplina: r.nome_disciplina, peso: numeroBr(r.peso), data: dataBr(r.data), obs: r.obs,
		};
		for (const a of r.alunos || []) {
			if (a.nota !== null) log[`Nota de ${a.nome || 'aluno'} (contrato ${a.contrato})`] = numeroBr(a.nota);
		}
		return log;
	},
	descricao: (r) => `${r.nome_tipo} - ${r.nome_turma} - ${r.nome_disciplina}`,
};
