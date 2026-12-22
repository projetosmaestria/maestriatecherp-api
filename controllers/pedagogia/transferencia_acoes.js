const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const xlog = require('../../databases/sq_xlog');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const cadastros = require('./cadastros');

/*
 * Pedagogia > Turmas > Transferências (1062): o que não é listagem (controllers/pedagogia/cadastros/transferencias.js).
 * Desktop: u_cadastroturmatransferencia.pas e u_dm_turma.pas (PesquisarListaTurmaTransferencia, TransferirAlunoTurma,
 * ImprimirTermo), com as decisões de 22/12/2026:
 *   GET    /turma_transferencia/contratos        alunos que estão em alguma turma (busca do contrato)
 *   GET    /turma_transferencia/origens          turmas em que o contrato está ativo (a origem, quando há mais de uma)
 *   GET    /turma_transferencia/destinos         turmas que podem receber o aluno (mesmo curso e pacote, não encerradas,
 *                                                 aceitando matrícula), com horários, última aula, alunos e capacidade
 *   POST   /turma_transferencia                  transfere (numa transação): fecha a origem e põe o aluno no destino
 *   DELETE /turma_transferencia/:id[,id]         desfaz (tudo ou nada): só sem presença nem nota na turma de destino
 *   GET    /turma_transferencia/:id/termo        dados do "Termo aditivo de transferência ao contrato"
 * Regras:
 *   - data da transferência escolhida (padrão hoje): não pode ser futura nem anterior à entrada do aluno na origem; com
 *     a turma de destino já iniciada, também não antes do início dela (turma que ainda vai começar recebe o aluno no
 *     início). A chamada (services/pedagogia/chamada.js) põe o aluno nas aulas da origem até a véspera e nas do destino
 *     a partir da data; aulas do destino já lançadas depois da data ficam sem ele (aviso);
 *   - "Diferença de aulas" (desktop): só as turmas cuja última aula lançada está a até N aulas da última aula da origem;
 *     as turmas no status do parâmetro "Status da turma no início" (LIG_ID_STATUS_TURMA01) sempre entram;
 *   - turma lotada pede confirmação (409 com precisa_confirmar), como em Turmas > Alunos.
 * Log: a transferência (tabela contrato_turma, registro = linha da origem) e uma linha no histórico das duas turmas.
 */

const PED = () => bancoEmpresa.banco('pedagogico');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });
const def = () => cadastros.DEFINICOES.transferencias;
const defTurmas = () => cadastros.DEFINICOES.turmas;
const ctx = () => ({ consultar, executar, PED: PED(), PRI: PRI(), PUB: PUB() });

const LOG = () => ({ tabela: 'contrato_turma', entidade: 'Transferência de turma', rotulos: def().rotulos });
const LOG_TURMA = () => ({ tabela: 'turma', entidade: 'Turma', rotulos: { aluno: 'Alunos' } });

const dataValida = (t) => /^\d{4}-\d{2}-\d{2}$/.test(String(t || '')) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`));
const dataBr = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('/') : '');
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const num = (v) => Number(v) || 0;
const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const ROTULO_DIA = () => defTurmas().ROTULO_DIA;
const qtd = (n, um, varios) => `${Number(n).toLocaleString('pt-BR')} ${Number(n) === 1 ? um : varios}`;

class ErroTransferencia extends Error {
	constructor(status, message, extra = {}) {
		super(message);
		this.status = status;
		this.extra = extra;
	}
}

function falha(res, erro, mensagem) {
	if (erro instanceof ErroTransferencia) return res.status(erro.status).json({ message: erro.message, erros: erro.status === 422 ? erro.message.split('; ') : undefined, ...erro.extra });
	const codigo = erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
	if (['ER_BAD_DB_ERROR', 'ER_NO_SUCH_TABLE'].includes(codigo)) return res.status(503).json({ message: cadastros.SEM_BANCO });
	console.error(`${mensagem}:`, erro);
	return res.status(500).json({ message: `${mensagem}.` });
}

async function preparar() {
	await def().preparar({ consultar, PED: PED() });
}

/* ---------- consultas de apoio ---------- */

/** Turma (das empresas liberadas ao usuário) com o que a transferência confere. */
async function turmaLiberada(req, codigo, transaction) {
	const empresa = defTurmas().EMPRESA(PED(), 't');
	const [t] = await consultar(`SELECT t.ID_TURMA codigo, t.DESCRICAO descricao, t.LIG_ID_CURSO curso, IFNULL(c.DESCRICAO, '') nome_curso,
		IFNULL(t.LIG_ID_PACOTE, 0) pacote, IFNULL(pc.DESCRICAO, '') nome_pacote, IFNULL(t.LIG_ID_STATUS, 0) status, IFNULL(TRIM(st.DESCRICAO), '') nome_status,
		IFNULL(t.CAPACIDADE_ALUNO, 0) capacidade, IFNULL(t.PERMITIR_MATRICULA, 'True') permitir_matricula,
		DATE_FORMAT(NULLIF(t.DATA_INICIO, '0000-00-00'), '%Y-%m-%d') inicio, DATE_FORMAT(NULLIF(t.DATA_TERMINO, '0000-00-00'), '%Y-%m-%d') termino,
		${empresa} empresa,
		(SELECT COUNT(*) FROM ${PED()}.contrato_turma ca WHERE ca.LIG_ID_TURMA_ORIGEM = t.ID_TURMA AND ca.SITUACAO = 'True') alunos
		FROM ${PED()}.turma t LEFT JOIN ${PED()}.curso c ON c.ID_CURSO = t.LIG_ID_CURSO LEFT JOIN ${PED()}.pacote pc ON pc.ID_PACOTE = t.LIG_ID_PACOTE
		LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = t.LIG_ID_STATUS
		WHERE t.ID_TURMA = :codigo ${await filiais.condicao(req, empresa)}`, { codigo }, transaction);
	if (!t) return null;
	['codigo', 'curso', 'pacote', 'status', 'capacidade', 'empresa', 'alunos'].forEach((k) => { t[k] = num(t[k]); });
	return t;
}

/** Última aula lançada da turma: a posição no curso (prioridade da aula), o nome e a data. */
async function ultimaAula({ consultar: q, PED: P }, turma) {
	const [a] = await q(`SELECT aa.PRIORIDADE prioridade, aa.DESCRICAO descricao, DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data
		FROM ${P}.pauta p JOIN ${P}.pauta_conteudo pc ON pc.LIG_ID_PAUTA = p.ID_PAUTA
		JOIN ${P}.aula_conteudo ac ON ac.ID_CONTEUDO = pc.LIG_ID_CONTEUDO JOIN ${P}.aula aa ON aa.ID_AULA = ac.LIG_ID_AULA
		WHERE p.LIG_ID_TURMA = :turma AND p.SITUACAO_PAUTA = 'True' ORDER BY p.AULA_DATA DESC, aa.PRIORIDADE DESC, ac.PRIORIDADE LIMIT 1`, { turma }).catch(() => []);
	return a ? { prioridade: num(a.prioridade), descricao: a.descricao || '', data: a.data } : null;
}

/** Horários semanais da turma (dia, início, fim, professor e sala). */
async function horariosDa({ consultar: q, PED: P, PUB: U }, turma) {
	if (!turma) return [];
	const linhas = await q(`SELECT UPPER(h.DIA_SEMANA) dia, TIME_FORMAT(h.HORA_INICIAL, '%H:%i') inicio, TIME_FORMAT(h.HORA_FINAL, '%H:%i') fim,
		IFNULL(v.NOME, '') professor, IFNULL(s.DESCRICAO, '') sala
		FROM ${P}.turma_horario h LEFT JOIN ${U}.cad_vend v ON v.CODIGO = h.LIG_ID_PROFESSOR LEFT JOIN ${P}.sala s ON s.ID_SALA = h.LIG_ID_SALA
		WHERE h.LIG_ID_TURMA = :turma ORDER BY FIELD(UPPER(h.DIA_SEMANA), ${Object.keys(ROTULO_DIA()).map((d) => `'${d}'`).join(', ')}), h.HORA_INICIAL`, { turma }).catch(() => []);
	return linhas.map((h) => ({ ...h, nome_dia: ROTULO_DIA()[h.dia] || h.dia }));
}

/** Quem gravou a transferência pelo SAX Web (log); a feita pelo desktop não tem. */
async function quemTransferiu(codigo) {
	const [l] = await xlog.query(`SELECT APELIDO apelido, DATE_FORMAT(DATA_HORA, '%Y-%m-%d %H:%i') data_hora FROM log_alteracao
		WHERE TABELA = 'contrato_turma' AND REGISTRO_ID = :codigo AND ACAO = 'I' ORDER BY ID LIMIT 1`, { replacements: { codigo: String(codigo) }, type: QueryTypes.SELECT }).catch(() => []);
	return l ? { apelido: l.apelido || '', data_hora: l.data_hora } : null;
}

/**
 * Por que a transferência não pode ser desfeita (lista vazia = pode): o aluno precisa estar ainda ativo na turma de
 * destino (entrada desta transferência), sem presença, nota ou reposição lá.
 */
async function impedimentosDesfazer({ consultar: q, PED: P }, r) {
	const motivos = [];
	const entrada = num(r.entrada_destino);
	if (!entrada) return ['o aluno não tem entrada na turma de destino'];
	const [d] = await q(`SELECT SITUACAO situacao, LIG_ID_TURMA_DESTINO destino FROM ${P}.contrato_turma WHERE ID_CONTROLE = :entrada`, { entrada });
	if (!d) return ['o aluno não tem entrada na turma de destino'];
	if (d.situacao !== 'True') motivos.push(num(d.destino) ? 'o aluno já foi transferido de novo a partir da turma de destino' : 'o aluno foi removido da turma de destino');
	const [ativa] = await q(`SELECT 1 x FROM ${P}.contrato_turma WHERE LIG_ID_CONTRATO = :contrato AND LIG_ID_TURMA_ORIGEM = :origem AND SITUACAO = 'True' LIMIT 1`,
		{ contrato: r.contrato, origem: r.turma_origem });
	if (ativa) motivos.push('o aluno já voltou para a turma de origem');
	const [{ presencas }] = await q(`SELECT COUNT(*) presencas FROM ${P}.pauta_aula pa JOIN ${P}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA
		WHERE pa.LIG_ID_CONTRATO = :contrato AND p.LIG_ID_TURMA = :destino`, { contrato: r.contrato, destino: r.turma_destino });
	if (num(presencas)) motivos.push(`o aluno já está em ${qtd(presencas, 'chamada', 'chamadas')} da turma de destino`);
	const [{ notas }] = await q(`SELECT COUNT(*) notas FROM ${P}.avaliacoes_notas n JOIN ${P}.avaliacoes a ON a.ID_AVALIACAO = n.LIG_ID_AVALIACAO
		WHERE n.LIG_ID_CONTRATO = :contrato AND a.LIG_ID_TURMA = :destino`, { contrato: r.contrato, destino: r.turma_destino }).catch(() => [{ notas: 0 }]);
	if (num(notas)) motivos.push(`o aluno já tem ${qtd(notas, 'nota', 'notas')} na turma de destino`);
	const [{ reposicoes }] = await q(`SELECT COUNT(*) reposicoes FROM ${P}.pauta_aula_reposicao rp JOIN ${P}.pauta_aula pa ON pa.ID_CONTROLE = rp.LIG_ID_PAUTA_AULA
		WHERE pa.LIG_ID_CONTRATO = :contrato AND rp.LIG_ID_TURMA = :destino`, { contrato: r.contrato, destino: r.turma_destino }).catch(() => [{ reposicoes: 0 }]);
	if (num(reposicoes)) motivos.push(`o aluno tem ${qtd(reposicoes, 'reposição agendada', 'reposições agendadas')} na turma de destino`);
	return motivos;
}

/** Linha ativa do contrato numa turma (a origem da transferência), com o aluno. */
async function origemAtiva(req, controle, transaction) {
	const [o] = await consultar(`SELECT ct.ID_CONTROLE controle, ct.LIG_ID_CONTRATO contrato, ct.LIG_ID_TURMA_ORIGEM turma, ct.SITUACAO situacao,
		DATE_FORMAT(NULLIF(ct.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d') entrada, o.CLIENTE aluno, IFNULL(cl.NOME, '') nome, o.LIG_ID_CURSO curso_contrato
		FROM ${PED()}.contrato_turma ct LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = ct.LIG_ID_CONTRATO LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = o.CLIENTE
		WHERE ct.ID_CONTROLE = :controle`, { controle }, transaction);
	if (!o) return null;
	const turma = await turmaLiberada(req, num(o.turma), transaction);
	if (!turma) return null;
	return { ...o, controle: num(o.controle), contrato: num(o.contrato), aluno: num(o.aluno), turma, curso_contrato: num(o.curso_contrato) };
}

/* ---------- rotas ---------- */

/** GET /contratos?texto=&limit= — alunos ativos em alguma turma das empresas liberadas (busca do contrato). */
async function contratos(req, res) {
	try {
		await preparar();
		const empresa = defTurmas().EMPRESA(PED(), 't');
		const texto = String(req.query.texto || '').trim();
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const repl = { texto: `%${texto}%`, numero: /^\d+$/.test(texto) ? Number(texto) : -1 };
		const filtro = texto ? 'AND (cl.NOME LIKE :texto OR t.DESCRICAO LIKE :texto OR ct.LIG_ID_CONTRATO = :numero)' : '';
		const base = `FROM ${PED()}.contrato_turma ct JOIN ${PED()}.turma t ON t.ID_TURMA = ct.LIG_ID_TURMA_ORIGEM
			LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = ct.LIG_ID_CONTRATO LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = o.CLIENTE
			WHERE ct.SITUACAO = 'True' ${await filiais.condicao(req, empresa)} ${filtro}`;
		const [{ total }] = await consultar(`SELECT COUNT(DISTINCT ct.LIG_ID_CONTRATO) total ${base}`, repl);
		const linhas = await consultar(`SELECT ct.LIG_ID_CONTRATO contrato, MAX(o.CLIENTE) aluno, MAX(IFNULL(cl.NOME, '')) nome, MAX(IFNULL(cl.CPF, '')) cpf,
			GROUP_CONCAT(DISTINCT t.DESCRICAO ORDER BY t.DESCRICAO SEPARATOR ', ') turmas, COUNT(DISTINCT ct.ID_CONTROLE) qtd_turmas, MAX(ct.ID_CONTROLE) recente
			${base} GROUP BY ct.LIG_ID_CONTRATO ORDER BY ${texto ? 'nome, contrato' : 'recente DESC'} LIMIT ${offset}, ${limit}`, repl);
		res.json({ total: num(total), data: linhas.map((l) => ({ ...l, contrato: num(l.contrato), aluno: num(l.aluno), qtd_turmas: num(l.qtd_turmas) })) });
	} catch (erro) {
		falha(res, erro, 'Erro ao buscar os alunos');
	}
}

/** GET /origens?contrato= — turmas em que o contrato está ativo (só as das empresas liberadas), com o status do contrato. */
async function origens(req, res) {
	try {
		await preparar();
		const contrato = parseInt(req.query.contrato, 10) || 0;
		const [cab] = await consultar(`SELECT o.CODIGO contrato, o.CLIENTE aluno, IFNULL(cl.NOME, '') nome, IFNULL(TRIM(st.DESCRICAO), '') status_contrato, IFNULL(st.COR, 0) cor_status
			FROM ${PRI()}.cad_orca o LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = o.CLIENTE LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = o.STATUS
			WHERE o.CODIGO = :contrato`, { contrato });
		if (!cab) throw new ErroTransferencia(404, `O contrato ${contrato} não existe.`);
		const ativas = await consultar(`SELECT ID_CONTROLE controle FROM ${PED()}.contrato_turma WHERE LIG_ID_CONTRATO = :contrato AND SITUACAO = 'True' ORDER BY ID_CONTROLE DESC`, { contrato });
		const lista = [];
		for (const a of ativas) {
			const o = await origemAtiva(req, num(a.controle));
			if (!o) continue;
			lista.push({
				controle: o.controle, turma: o.turma.codigo, nome_turma: o.turma.descricao, curso: o.turma.curso, nome_curso: o.turma.nome_curso,
				pacote: o.turma.pacote, nome_pacote: o.turma.nome_pacote, entrada: o.entrada, inicio: o.turma.inicio, termino: o.turma.termino,
				ultima_aula: await ultimaAula(ctx(), o.turma.codigo), horarios: await horariosDa(ctx(), o.turma.codigo),
			});
		}
		if (!lista.length) throw new ErroTransferencia(404, `${cab.nome || 'O aluno'} não está ativo em nenhuma turma das empresas liberadas para você.`);
		res.json({ ...cab, contrato: num(cab.contrato), aluno: num(cab.aluno), cor_status: num(cab.cor_status), origens: lista });
	} catch (erro) {
		falha(res, erro, 'Erro ao consultar as turmas do aluno');
	}
}

/** Status das turmas que sempre podem receber transferidos (parâmetro "Status da turma no início" da empresa). */
async function statusInicio(empresa) {
	const [l] = await consultar(`SELECT LIG_ID_STATUS_TURMA01 status FROM ${PED()}.parametro WHERE LIG_ID_EMPRESA = :empresa ORDER BY ID_PARAMETRO LIMIT 1`, { empresa }).catch(() => []);
	return num(l && l.status);
}

/**
 * Turmas que podem receber o aluno da origem: mesmo curso e pacote, outra turma, não encerrada na data, aceitando
 * matrícula, das empresas liberadas, sem o aluno ativo nela.
 */
async function candidatas(req, origem, data, difAulas) {
	const empresa = defTurmas().EMPRESA(PED(), 't');
	const linhas = await consultar(`SELECT t.ID_TURMA codigo FROM ${PED()}.turma t
		WHERE t.LIG_ID_CURSO = :curso AND IFNULL(t.LIG_ID_PACOTE, 0) = :pacote AND t.ID_TURMA <> :origem
		  AND IFNULL(t.PERMITIR_MATRICULA, 'True') <> 'False'
		  AND (t.DATA_TERMINO IS NULL OR t.DATA_TERMINO = '0000-00-00' OR t.DATA_TERMINO >= :data)
		  AND NOT EXISTS (SELECT 1 FROM ${PED()}.contrato_turma x WHERE x.LIG_ID_TURMA_ORIGEM = t.ID_TURMA AND x.LIG_ID_CONTRATO = :contrato AND x.SITUACAO = 'True')
		  ${await filiais.condicao(req, empresa)}
		ORDER BY t.DESCRICAO`, { curso: origem.turma.curso, pacote: origem.turma.pacote, origem: origem.turma.codigo, data, contrato: origem.contrato });
	const aulaOrigem = await ultimaAula(ctx(), origem.turma.codigo);
	const lista = [];
	for (const l of linhas) {
		const t = await turmaLiberada(req, num(l.codigo));
		if (!t) continue;
		const ultima = await ultimaAula(ctx(), t.codigo);
		const inicio = await statusInicio(t.empresa);
		const noInicio = inicio > 0 && t.status === inicio;
		// Diferença de aulas: a última aula da turma a até N aulas da última aula da origem (ou a turma no status inicial)
		if (difAulas > 0 && !noInicio) {
			if (!ultima || !aulaOrigem) continue;
			if (Math.abs(ultima.prioridade - aulaOrigem.prioridade) > difAulas) continue;
		}
		const [{ lancadas }] = await consultar(`SELECT COUNT(*) lancadas FROM ${PED()}.pauta WHERE LIG_ID_TURMA = :turma AND SITUACAO_PAUTA = 'True' AND AULA_DATA >= :data`, { turma: t.codigo, data });
		lista.push({
			codigo: t.codigo, descricao: t.descricao, nome_pacote: t.nome_pacote, nome_status: t.nome_status, no_status_inicio: noInicio ? 'S' : 'N',
			inicio: t.inicio, termino: t.termino, iniciada: t.inicio && t.inicio <= hoje() ? 'S' : 'N', capacidade: t.capacidade, alunos: t.alunos,
			lotada: t.capacidade > 0 && t.alunos >= t.capacidade ? 'S' : 'N', ultima_aula: ultima, horarios: await horariosDa(ctx(), t.codigo),
			lancadas_apos: num(lancadas),
			diferenca_aulas: ultima && aulaOrigem ? ultima.prioridade - aulaOrigem.prioridade : null,
		});
	}
	return { lista, aulaOrigem };
}

/** GET /destinos?controle=&data=&dif_aulas= — turmas que podem receber o aluno, com o que ajuda a escolher. */
async function destinos(req, res) {
	try {
		await preparar();
		const origem = await origemAtiva(req, parseInt(req.query.controle, 10) || 0);
		if (!origem || origem.situacao !== 'True') throw new ErroTransferencia(404, 'O aluno não está ativo nesta turma (ou a turma é de uma empresa não liberada para você).');
		const data = dataValida(req.query.data) ? String(req.query.data) : hoje();
		const difAulas = Math.max(parseInt(req.query.dif_aulas, 10) || 0, 0);
		const { lista, aulaOrigem } = await candidatas(req, origem, data, difAulas);
		res.json({ origem: { controle: origem.controle, turma: origem.turma.codigo, nome_turma: origem.turma.descricao, ultima_aula: aulaOrigem }, data, dif_aulas: difAulas, turmas: lista });
	} catch (erro) {
		falha(res, erro, 'Erro ao consultar as turmas de destino');
	}
}

/**
 * POST / — { controle (linha do aluno na turma de origem), destino (turma), data (AAAA-MM-DD, padrão hoje), obs, confirmar }:
 * fecha a origem e põe o aluno na turma de destino, numa transação.
 */
async function transferir(req, res) {
	try {
		await preparar();
		const b = req.body || {};
		const problemas = [];
		const controle = parseInt(b.controle, 10) || 0;
		const destino = parseInt(b.destino, 10) || 0;
		const data = String(b.data || '').slice(0, 10) || hoje();
		const obs = String(b.obs || '').trim();
		if (!controle) problemas.push('Escolha o aluno e a turma de origem');
		if (!destino) problemas.push('Escolha a turma de destino');
		if (!obs) problemas.push('Informe a observação (motivo da transferência)');
		else if (obs.length > 5000) problemas.push('A observação deve ter até 5.000 caracteres');
		if (!dataValida(data)) problemas.push('A data da transferência é inválida');
		else if (data > hoje()) problemas.push('A data da transferência não pode ser futura');
		const origem = controle ? await origemAtiva(req, controle) : null;
		if (controle && (!origem || origem.situacao !== 'True')) problemas.push('O aluno não está ativo na turma de origem (ou ela é de uma empresa não liberada para você)');
		const turmaDestino = destino ? await turmaLiberada(req, destino) : null;
		if (destino && !turmaDestino) problemas.push('Turma de destino não encontrada nas empresas liberadas para você');
		if (origem && origem.situacao === 'True' && turmaDestino) {
			const t = turmaDestino;
			if (t.codigo === origem.turma.codigo) problemas.push('O aluno já está nesta turma: escolha outra turma de destino');
			if (t.curso !== origem.turma.curso) problemas.push('A turma de destino é de outro curso: a troca de curso é feita pelo contrato');
			else if (t.pacote !== origem.turma.pacote) problemas.push('A turma de destino é de outro pacote: escolha uma turma do mesmo pacote (a troca de pacote é feita pelo contrato)');
			if (t.permitir_matricula === 'False') problemas.push('A turma de destino não permite matrículas (campo "Permitir matrículas" = Não)');
			if (dataValida(data) && t.termino && t.termino < data) problemas.push(`A turma de destino terminou em ${dataBr(t.termino)}`);
			if (dataValida(data) && origem.entrada && data < origem.entrada) problemas.push(`A data não pode ser anterior à entrada do aluno na turma de origem (${dataBr(origem.entrada)})`);
			if (dataValida(data) && t.inicio && t.inicio <= hoje() && data < t.inicio) problemas.push(`A data não pode ser anterior ao início da turma de destino (${dataBr(t.inicio)})`);
			const [ja] = await consultar(`SELECT 1 x FROM ${PED()}.contrato_turma WHERE LIG_ID_CONTRATO = :contrato AND LIG_ID_TURMA_ORIGEM = :turma AND SITUACAO = 'True' LIMIT 1`, { contrato: origem.contrato, turma: t.codigo });
			if (ja && t.codigo !== origem.turma.codigo) problemas.push(`${origem.nome || 'O aluno'} já está ativo na turma de destino`);
		}
		if (problemas.length) throw new ErroTransferencia(422, problemas.join('; '));
		const t = turmaDestino;
		if (t.capacidade > 0 && t.alunos >= t.capacidade && !b.confirmar) {
			throw new ErroTransferencia(409, `A turma ${t.descricao} está com a capacidade completa (${t.alunos} de ${t.capacidade} alunos). Deseja transferir mesmo assim?`, { precisa_confirmar: true });
		}
		const [{ lancadas }] = await consultar(`SELECT COUNT(*) lancadas FROM ${PED()}.pauta WHERE LIG_ID_TURMA = :turma AND SITUACAO_PAUTA = 'True' AND AULA_DATA >= :data`, { turma: t.codigo, data });

		const texto = def().latin1(obs);
		const entrada = await principal.transaction(async (tr) => {
			// Confere de novo dentro da transação (outra pessoa pode ter transferido o mesmo aluno)
			const [atual] = await consultar(`SELECT SITUACAO situacao FROM ${PED()}.contrato_turma WHERE ID_CONTROLE = :controle FOR UPDATE`, { controle }, tr);
			if (!atual || atual.situacao !== 'True') throw new ErroTransferencia(409, 'O aluno acabou de sair desta turma (outra transferência ou remoção). Atualize a tela.');
			await executar(`UPDATE ${PED()}.contrato_turma SET SITUACAO = 'False', LIG_ID_TURMA_DESTINO = :destino, DATA_TRANSFERENCIA = :data, OBS = :obs WHERE ID_CONTROLE = :controle`,
				{ destino: t.codigo, data, obs: texto, controle }, tr);
			const [id] = await principal.query(`INSERT INTO ${PED()}.contrato_turma (LIG_ID_CONTRATO, LIG_ID_TURMA_ORIGEM, SITUACAO, DATA_CADASTRO, DATA_TRANSFERENCIA)
				VALUES (:contrato, :turma, 'True', :data, NULL)`, { replacements: { contrato: origem.contrato, turma: t.codigo, data }, type: QueryTypes.INSERT, transaction: tr });
			return id;
		});

		const [registro] = await consultar(`SELECT ${def().select(ctx())} FROM ${PED()}.contrato_turma ct ${def().joins(ctx())} WHERE ct.ID_CONTROLE = :controle`, { controle });
		def().detalhar(registro);
		await auditoria.registrar(req, { ...LOG(), registroId: controle, acao: 'I', depois: def().paraLog(registro), descricao: def().descricao(registro) });
		await auditoria.registrar(req, {
			...LOG_TURMA(), registroId: origem.turma.codigo, acao: 'A', descricao: `${origem.turma.descricao}: aluno transferido`,
			antes: { aluno: `Contrato ${origem.contrato} - ${origem.nome}` }, depois: { aluno: `Transferido em ${dataBr(data)} para ${t.descricao}: ${texto}` },
		});
		await auditoria.registrar(req, {
			...LOG_TURMA(), registroId: t.codigo, acao: 'A', descricao: `${t.descricao}: aluno recebido por transferência`,
			antes: { aluno: '' }, depois: { aluno: `Recebido de ${origem.turma.descricao} em ${dataBr(data)}: contrato ${origem.contrato} - ${origem.nome}` },
		});
		const avisos = [];
		if (num(lancadas)) avisos.push(`A turma ${t.descricao} já tem ${qtd(lancadas, 'aula lançada', 'aulas lançadas')} a partir de ${dataBr(data)}: o aluno não aparece nessas chamadas (altere a chamada para incluí-lo).`);
		if (t.inicio && t.inicio > data) avisos.push(`A turma ${t.descricao} começa em ${dataBr(t.inicio)}: o aluno entra nas chamadas a partir do início dela.`);
		res.json({ ...registro, codigo: helper.verificarCodificarPk(registro.codigo), entrada_destino: num(entrada), avisos, message: `Transferência feita: ${origem.nome || 'o aluno'} passou para a turma ${t.descricao}.` });
	} catch (erro) {
		falha(res, erro, 'Erro ao transferir o aluno. Nada foi gravado');
	}
}

/** DELETE /:id[,id...] — desfaz as transferências (tudo ou nada: com uma que não pode, nenhuma é desfeita). */
async function desfazer(req, res) {
	try {
		await preparar();
		const codigos = [...new Set(String(req.params.id).split(',').map(codigoDe).filter(Boolean))];
		const restricao = await def().restricao(req);
		const registros = [];
		for (const codigo of codigos) {
			const [r] = await consultar(`SELECT ${def().select(ctx())} FROM ${PED()}.contrato_turma ct ${def().joins(ctx())} WHERE ct.ID_CONTROLE = :codigo ${restricao}`, { codigo });
			if (r) {
				def().detalhar(r);
				registros.push(r);
			}
		}
		if (!registros.length) return res.status(404).json({ message: 'Transferência não encontrada.' });
		const bloqueados = [];
		for (const r of registros) {
			const motivos = await impedimentosDesfazer(ctx(), r);
			if (motivos.length) bloqueados.push(`${def().descricao(r)} (nº ${r.codigo}): ${motivos.join(', ')}`);
		}
		if (bloqueados.length) {
			return res.status(409).json({
				message: `Nenhuma transferência foi desfeita: só dá para desfazer enquanto o aluno não tem chamada, nota nem reposição na turma de destino; nesse caso, faça uma nova transferência de volta. ${bloqueados.join('; ')}`,
				bloqueados,
			});
		}
		await principal.transaction(async (tr) => {
			for (const r of registros) {
				await executar(`DELETE FROM ${PED()}.contrato_turma WHERE ID_CONTROLE = :entrada AND SITUACAO = 'True'`, { entrada: r.entrada_destino }, tr);
				await executar(`UPDATE ${PED()}.contrato_turma SET SITUACAO = 'True', LIG_ID_TURMA_DESTINO = NULL, DATA_TRANSFERENCIA = NULL, OBS = NULL WHERE ID_CONTROLE = :codigo`,
					{ codigo: r.codigo }, tr);
			}
		});
		for (const r of registros) {
			await auditoria.registrar(req, { ...LOG(), registroId: r.codigo, acao: 'E', antes: def().paraLog(r), descricao: `Transferência desfeita: ${def().descricao(r)}` });
			await auditoria.registrar(req, {
				...LOG_TURMA(), registroId: r.turma_origem, acao: 'A', descricao: `${r.nome_turma_origem}: transferência desfeita`,
				antes: { aluno: `Transferido para ${r.nome_turma_destino}` }, depois: { aluno: `Voltou à turma (transferência desfeita): contrato ${r.contrato} - ${r.nome_aluno}` },
			});
			await auditoria.registrar(req, {
				...LOG_TURMA(), registroId: r.turma_destino, acao: 'A', descricao: `${r.nome_turma_destino}: transferência desfeita`,
				antes: { aluno: `Contrato ${r.contrato} - ${r.nome_aluno}` }, depois: { aluno: `Saiu da turma (transferência desfeita, voltou para ${r.nome_turma_origem})` },
			});
		}
		const n = registros.length;
		res.json({ message: n === 1 ? `Transferência desfeita: ${registros[0].nome_aluno || 'o aluno'} voltou para ${registros[0].nome_turma_origem}.` : `${n} transferências desfeitas.` });
	} catch (erro) {
		falha(res, erro, 'Erro ao desfazer a transferência. Nada foi alterado');
	}
}

/**
 * GET /:id/termo — dados do "Termo aditivo de transferência ao contrato": a empresa da turma de origem, o aluno, o
 * contratante (responsável financeiro do contrato ou, sem ele, o próprio aluno), as turmas e a data.
 */
async function termo(req, res) {
	try {
		await preparar();
		const codigo = codigoDe(req.params.id);
		const restricao = await def().restricao(req);
		const [r] = await consultar(`SELECT ${def().select(ctx())}, o.CODIGO_RESPONSAVEL_FINANCEIRO responsavel FROM ${PED()}.contrato_turma ct ${def().joins(ctx())}
			WHERE ct.ID_CONTROLE = :codigo ${restricao}`, { codigo });
		if (!r) return res.status(404).json({ message: 'Transferência não encontrada.' });
		def().detalhar(r);
		const pessoa = async (cliente) => {
			if (!num(cliente)) return null;
			const [p] = await consultar(`SELECT NOME nome, IF(DATA_NASC > '1900-01-01', DATE_FORMAT(DATA_NASC, '%Y-%m-%d'), NULL) nascimento,
				TRIM(CONCAT(IFNULL(ENDERECO, ''), IF(TRIM(IFNULL(NUMERO, '')) <> '', CONCAT(', ', TRIM(NUMERO)), ''), IF(TRIM(IFNULL(COMPLEMENTO, '')) <> '', CONCAT(' - ', TRIM(COMPLEMENTO)), ''))) endereco,
				IFNULL(BAIRRO, '') bairro, IFNULL(CEP, '') cep, IFNULL(CIDADE, '') cidade, IFNULL(ESTADO, '') uf, IFNULL(RG, '') rg, IFNULL(CPF, '') cpf,
				COALESCE(NULLIF(TRIM(CELULAR), ''), NULLIF(TRIM(TELEFONE_RES), ''), NULLIF(TRIM(TELEFONE_COM), ''), '') telefone
				FROM ${PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente: num(cliente) });
			return p || null;
		};
		const aluno = await pessoa(r.aluno);
		const contratante = num(r.responsavel) && num(r.responsavel) !== num(r.aluno) ? await pessoa(r.responsavel) : aluno;
		const [empresa] = await consultar(`SELECT e.FILIAL codigo, e.RAZAO_SOCIAL razao_social, e.CNPJ cnpj, e.CIDADE cidade, e.ESTADO uf,
			TRIM(CONCAT(IFNULL(e.ENDERECO, ''), IF(TRIM(IFNULL(e.NUMERO, '')) <> '', CONCAT(', nº ', TRIM(e.NUMERO)), ''), IF(TRIM(IFNULL(e.BAIRRO, '')) <> '', CONCAT(', bairro ', TRIM(e.BAIRRO)), ''))) endereco
			FROM ${PRI()}.empresas e WHERE e.FILIAL = :empresa`, { empresa: num(r.empresa) || 0 }).catch(() => []);
		res.json({
			codigo: helper.verificarCodificarPk(r.codigo), contrato: r.contrato, data: r.data, obs: r.obs,
			turma_origem: r.nome_turma_origem, turma_destino: r.nome_turma_destino, curso: r.nome_curso,
			empresa: empresa || null, aluno, contratante, contratante_e_aluno: contratante === aluno ? 'S' : 'N',
		});
	} catch (erro) {
		falha(res, erro, 'Erro ao montar o termo de transferência');
	}
}

module.exports = { contratos, origens, destinos, transferir, desfazer, termo, horariosDa, impedimentosDesfazer, quemTransferiu, ultimaAula, ErroTransferencia };
