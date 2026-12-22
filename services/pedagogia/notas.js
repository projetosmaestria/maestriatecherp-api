/*
 * Notas e situação do aluno numa disciplina da turma (Pedagogia > Avaliações, decisões de 21/12/2026).
 *
 * - Média ponderada pelos pesos das avaliações em que o aluno tem nota: Σ(nota × peso) / Σ(peso). Com os pesos da
 *   disciplina fechando 10, é a mesma média do certificado do desktop (Σ(nota/10 × peso)); o "Encerrar disciplina" do
 *   desktop dividia pela quantidade de avaliações, o que dava outro número.
 * - Avaliação sem nota do aluno não entra na média: o aluno fica com "notas pendentes".
 * - Frequência: aulas lançadas da disciplina na turma, presente ou falta reposta com presença conta como presença
 *   (a mesma regra da janela de frequência do contrato, controllers/pedagogia/presenca_acoes.js).
 * - Mínimos: média e frequência do curso para a disciplina (cadastro do curso, curso_disciplina.MEDIA e
 *   PERC_FREQUENCIA), primeiro a linha do pacote da turma; 0 = sem mínimo.
 * - Situação: EM_ANDAMENTO enquanto a disciplina não foi finalizada na turma (Pautas, 1059.04); finalizada:
 *   NOTAS_PENDENTES (falta nota), REPROVADO_FREQUENCIA, REPROVADO_NOTA ou APROVADO. TRANSFERIDO só na frequência do
 *   contrato, para a turma de onde o aluno saiu (a situação vale na turma de destino, com a frequência somada).
 */

const SITUACOES = {
	EM_ANDAMENTO: 'Em andamento',
	NOTAS_PENDENTES: 'Notas pendentes',
	APROVADO: 'Aprovado',
	REPROVADO_NOTA: 'Reprovado por nota',
	REPROVADO_FREQUENCIA: 'Reprovado por frequência',
	// Janela "Frequência e notas" do contrato: a disciplina na turma de onde o aluno saiu por transferência
	TRANSFERIDO: 'Transferido',
};

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const arredondar = (v, casas = 2) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10 ** casas) / 10 ** casas);

/** Média ponderada das notas lançadas ({ nota, peso }[], nota nula = sem nota). */
function media(notas) {
	const com = notas.filter((n) => n.nota !== null && n.nota !== undefined);
	const pesos = com.reduce((s, n) => s + Number(n.peso || 0), 0);
	if (!com.length || pesos <= 0) return null;
	return arredondar(com.reduce((s, n) => s + Number(n.nota) * Number(n.peso || 0), 0) / pesos);
}

/** Situação do aluno na disciplina. */
function situacao({ finalizada, pendentes, media: m, frequencia, minimos }) {
	if (!finalizada) return 'EM_ANDAMENTO';
	if (pendentes > 0) return 'NOTAS_PENDENTES';
	if (minimos.frequencia > 0 && frequencia !== null && frequencia < minimos.frequencia) return 'REPROVADO_FREQUENCIA';
	if (minimos.media > 0 && (m === null || m < minimos.media)) return 'REPROVADO_NOTA';
	return 'APROVADO';
}

/** Média e frequência mínimas do curso da turma para a disciplina (pacote da turma primeiro). */
async function minimos(consultar, PED, turma, disciplina) {
	const [m] = await consultar(`SELECT cd.MEDIA media, cd.PERC_FREQUENCIA frequencia
		FROM ${PED}.turma t JOIN ${PED}.curso_disciplina cd ON cd.LIG_ID_CURSO = t.LIG_ID_CURSO AND cd.LIG_ID_DISCIPLINA = :disciplina
		WHERE t.ID_TURMA = :turma ORDER BY cd.LIG_ID_PACOTE = t.LIG_ID_PACOTE DESC, cd.MEDIA DESC LIMIT 1`, { turma, disciplina }).catch(() => []);
	return { media: Number(m && m.media) || 0, frequencia: Number(m && m.frequencia) || 0 };
}

/** A disciplina foi finalizada na turma (alguma pauta com SITUACAO_DISCIPLINA). */
async function finalizada(consultar, PED, turma, disciplina) {
	const [f] = await consultar(`SELECT 1 x FROM ${PED}.pauta WHERE LIG_ID_TURMA = :turma AND LIG_ID_DISCIPLINA = :disciplina AND SITUACAO_DISCIPLINA = 'True' LIMIT 1`, { turma, disciplina });
	return Boolean(f);
}

/** Frequência (%) de cada contrato nas aulas lançadas da disciplina na turma: { contrato: { aulas, presentes, frequencia } }. */
async function frequencias(consultar, PED, turma, disciplina, contratos = null) {
	const linhas = await consultar(`SELECT pa.LIG_ID_CONTRATO contrato, COUNT(*) aulas,
		SUM(IFNULL(pa.PRESENCA, '') = 'True' OR IFNULL(r.PRESENCA, '') = 'True') presentes
		FROM ${PED}.pauta_aula pa
		JOIN ${PED}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA AND p.SITUACAO_PAUTA = 'True'
		LEFT JOIN ${PED}.pauta_aula_reposicao r ON r.ID_REPOSICAO = (SELECT MAX(r2.ID_REPOSICAO) FROM ${PED}.pauta_aula_reposicao r2 WHERE r2.LIG_ID_PAUTA_AULA = pa.ID_CONTROLE)
		WHERE p.LIG_ID_TURMA = :turma AND p.LIG_ID_DISCIPLINA = :disciplina ${contratos ? 'AND pa.LIG_ID_CONTRATO IN (:contratos)' : ''}
		GROUP BY pa.LIG_ID_CONTRATO`, { turma, disciplina, contratos: contratos && contratos.length ? contratos : [0] });
	const mapa = {};
	for (const l of linhas) {
		const aulas = Number(l.aulas) || 0;
		const presentes = Number(l.presentes) || 0;
		mapa[l.contrato] = { aulas, presentes, frequencia: aulas ? arredondar((presentes * 100) / aulas, 1) : null };
	}
	return mapa;
}

/**
 * Notas da disciplina na turma: as avaliações (tipo, peso, data) e cada aluno (ativos e os que têm nota) com as notas,
 * média, frequência e situação. Usado pelo relatório "Notas da turma" e pela prévia da avaliação.
 */
async function daTurma({ consultar, PED, PRI, PUB }, turma, disciplina) {
	const avaliacoes = await consultar(`SELECT a.ID_AVALIACAO codigo, a.LIG_ID_TIPOAVALIACAO tipo, IFNULL(TRIM(st.DESCRICAO), '') nome_tipo, a.PESO peso
		FROM ${PED}.avaliacoes a LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = a.LIG_ID_TIPOAVALIACAO
		WHERE a.LIG_ID_TURMA = :turma AND a.LIG_ID_DISCIPLINA = :disciplina ORDER BY a.ID_AVALIACAO`, { turma, disciplina });
	const ids = avaliacoes.map((a) => a.codigo);
	const notas = ids.length ? await consultar(`SELECT n.LIG_ID_AVALIACAO avaliacao, n.LIG_ID_CONTRATO contrato, n.NOTA nota
		FROM ${PED}.avaliacoes_notas n WHERE n.LIG_ID_AVALIACAO IN (:ids)`, { ids }) : [];
	const alunos = await consultar(`SELECT x.contrato, o.CLIENTE aluno, IFNULL(c.NOME, '') nome, IFNULL(TRIM(st.DESCRICAO), '') status_contrato, IFNULL(st.COR, 0) cor_status,
		IFNULL((SELECT CASE WHEN ct.SITUACAO = 'True' THEN 'ATIVO' WHEN ct.LIG_ID_TURMA_DESTINO IS NOT NULL AND ct.LIG_ID_TURMA_DESTINO <> 0 THEN 'TRANSFERIDO' ELSE 'REMOVIDO' END
			FROM ${PED}.contrato_turma ct WHERE ct.LIG_ID_CONTRATO = x.contrato AND ct.LIG_ID_TURMA_ORIGEM = :turma ORDER BY ct.ID_CONTROLE DESC LIMIT 1), 'FORA') situacao_na_turma
		FROM (SELECT ct.LIG_ID_CONTRATO contrato FROM ${PED}.contrato_turma ct WHERE ct.LIG_ID_TURMA_ORIGEM = :turma AND ct.SITUACAO = 'True'
			UNION SELECT n.LIG_ID_CONTRATO FROM ${PED}.avaliacoes_notas n WHERE n.LIG_ID_AVALIACAO IN (:ids)) x
		LEFT JOIN ${PRI}.cad_orca o ON o.CODIGO = x.contrato
		LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = o.CLIENTE
		LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = o.STATUS
		ORDER BY c.NOME, x.contrato`, { turma, ids: ids.length ? ids : [0] });
	const [min, fin, freq] = await Promise.all([
		minimos(consultar, PED, turma, disciplina),
		finalizada(consultar, PED, turma, disciplina),
		frequencias(consultar, PED, turma, disciplina, alunos.map((a) => a.contrato)),
	]);
	const porAluno = {};
	for (const n of notas) (porAluno[n.contrato] = porAluno[n.contrato] || {})[n.avaliacao] = Number(n.nota);
	const lista = alunos.map((a) => {
		const minhas = porAluno[a.contrato] || {};
		const itens = avaliacoes.map((av) => ({ nota: minhas[av.codigo] === undefined ? null : minhas[av.codigo], peso: Number(av.peso) }));
		const m = media(itens);
		const pendentes = a.situacao_na_turma === 'ATIVO' ? itens.filter((i) => i.nota === null).length : 0;
		const f = freq[a.contrato] || { aulas: 0, presentes: 0, frequencia: null };
		return {
			contrato: Number(a.contrato), aluno: Number(a.aluno) || 0, nome: a.nome, status_contrato: a.status_contrato, cor_status: Number(a.cor_status) || 0,
			situacao_na_turma: a.situacao_na_turma, notas: Object.fromEntries(avaliacoes.map((av) => [av.codigo, minhas[av.codigo] === undefined ? null : minhas[av.codigo]])),
			media: m, pendentes, aulas: f.aulas, presentes: f.presentes, frequencia: f.frequencia,
			situacao: situacao({ finalizada: fin, pendentes, media: m, frequencia: f.frequencia, minimos: min }),
		};
	});
	return {
		avaliacoes: avaliacoes.map((a) => ({ ...a, codigo: Number(a.codigo), tipo: Number(a.tipo), peso: Number(a.peso) })),
		soma_pesos: arredondar(avaliacoes.reduce((s, a) => s + Number(a.peso || 0), 0)),
		minimos: min, finalizada: fin ? 'S' : 'N', alunos: lista,
	};
}

/** Notas de um contrato numa disciplina da turma (janela "Frequência e notas" do contrato). */
async function doContrato({ consultar, PED, PUB }, contrato, turma, disciplina, frequencia) {
	const linhas = await consultar(`SELECT a.ID_AVALIACAO codigo, IFNULL(TRIM(st.DESCRICAO), '') nome_tipo, a.PESO peso,
		DATE_FORMAT(COALESCE(a.DATA_AVALIACAO, NULLIF(n.DATA_AVALIACAO, '0000-00-00')), '%Y-%m-%d') data, n.NOTA nota
		FROM ${PED}.avaliacoes a
		LEFT JOIN ${PED}.avaliacoes_notas n ON n.LIG_ID_AVALIACAO = a.ID_AVALIACAO AND n.LIG_ID_CONTRATO = :contrato
		LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = a.LIG_ID_TIPOAVALIACAO
		WHERE a.LIG_ID_TURMA = :turma AND a.LIG_ID_DISCIPLINA = :disciplina ORDER BY a.ID_AVALIACAO`, { contrato, turma, disciplina })
		.catch(async (erro) => {
			// Base sem a coluna DATA_AVALIACAO (script_pedagogia_avaliacoes.sql): a data vem só da nota
			if (!/DATA_AVALIACAO/.test(String(erro && erro.message))) throw erro;
			return consultar(`SELECT a.ID_AVALIACAO codigo, IFNULL(TRIM(st.DESCRICAO), '') nome_tipo, a.PESO peso,
				DATE_FORMAT(NULLIF(n.DATA_AVALIACAO, '0000-00-00'), '%Y-%m-%d') data, n.NOTA nota
				FROM ${PED}.avaliacoes a
				LEFT JOIN ${PED}.avaliacoes_notas n ON n.LIG_ID_AVALIACAO = a.ID_AVALIACAO AND n.LIG_ID_CONTRATO = :contrato
				LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = a.LIG_ID_TIPOAVALIACAO
				WHERE a.LIG_ID_TURMA = :turma AND a.LIG_ID_DISCIPLINA = :disciplina ORDER BY a.ID_AVALIACAO`, { contrato, turma, disciplina });
		});
	const avaliacoes = linhas.map((l) => ({ codigo: Number(l.codigo), nome_tipo: l.nome_tipo, peso: Number(l.peso), data: l.data, nota: num(l.nota) }));
	const [min, fin] = await Promise.all([minimos(consultar, PED, turma, disciplina), finalizada(consultar, PED, turma, disciplina)]);
	const m = media(avaliacoes);
	const pendentes = avaliacoes.filter((a) => a.nota === null).length;
	return {
		avaliacoes, media: m, pendentes, minimos: min,
		situacao: situacao({ finalizada: fin, pendentes, media: m, frequencia, minimos: min }),
	};
}

module.exports = { SITUACOES, media, situacao, minimos, finalizada, frequencias, daTurma, doContrato };
