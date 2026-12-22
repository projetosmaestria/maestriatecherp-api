const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const cadastros = require('./cadastros');
const prePauta = require('../../services/pedagogia/pre_pauta');
const chamada = require('../../services/pedagogia/chamada');
const { mensagem: mensagemPermissao } = require('../../middlewares/permissao_pedagogia');

/*
 * Ações das pautas de chamada (Pedagogia > Pautas de chamada; desktop u_consultapauta.pas, u_cadastropauta.pas,
 * u_cadastropautareposicao.pas e u_dm_pauta.pas; decisões de 21/12/2026):
 *   GET    /pauta/:id/lancamento                         dados para lançar ou alterar a chamada da aula
 *   PUT    /pauta/:id/chamada                            lança (1059.02) ou altera (181.01) a chamada; mudar a data: 183.01
 *   DELETE /pauta/:id/chamada                            exclui a chamada: a aula volta a prevista (180.01)
 *   POST   /pauta/:id/disciplina/finalizar               finaliza a disciplina na turma (1059.04)
 *   POST   /pauta/:id/disciplina/estornar                estorna a finalização (1059.04)
 *   PUT    /pauta/:id/chamada/:controle/justificativa    justifica a falta (1059.05); DELETE retira
 *   POST   /pauta/:id/chamada/:controle/reposicao        agenda reposição (1059.06); DELETE exclui
 *   PUT    /pauta/:id/chamada/:controle/reposicao        presença do aluno na reposição (1059.06)
 *   GET    /pauta/:id/turmas_reposicao                   turmas onde repor a aula (mesmo curso, outra turma)
 *   GET    /pauta/reposicao/:reposicao                   dados da guia de reposição
 *   GET    /pauta/contrato/:contrato/status              histórico de status do contrato
 *   POST   /pauta/aluno/:cliente/observacoes             histórico de observação do aluno (001.19); DELETE (001.20)
 * Toda gravação numa transação só (o desktop gravava a chamada antes da aula, sem transação) e no histórico da aula
 * (auditoria, tabela pauta). A aula de empresa não liberada ao usuário responde 404.
 */

const PED = () => bancoEmpresa.banco('pedagogico');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const def = cadastros.DEFINICOES.pautas;
const ctx = () => ({ consultar, PED: PED(), PRI: PRI(), PUB: PUB() });
const ctxT = (t) => ({ consultar: chamada.consultarCom(principal, t), executar: chamada.executarCom(principal, t), PED: PED(), PRI: PRI(), PUB: PUB(), transaction: t });

const LOG = {
	tabela: 'pauta', entidade: 'Pauta de chamada',
	rotulos: {
		situacao: 'Situação', data: 'Data da aula', professor: 'Professor', justificativa_professor: 'Justificativa da troca de professor',
		presentes: 'Presentes', faltas: 'Faltas', conteudos: 'Conteúdos dados', diario: 'Diário de classe', disciplina: 'Disciplina finalizada',
		justificativa: 'Falta justificada', reposicao: 'Reposição', presenca_reposicao: 'Presença na reposição',
	},
};

const dataValida = (t) => /^\d{4}-\d{2}-\d{2}$/.test(String(t || '')) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`));
const horaValida = (t) => /^\d{1,2}:\d{2}$/.test(String(t || '')) && Number(String(t).split(':')[0]) < 24 && Number(String(t).split(':')[1]) < 60;
const dataBr = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('/') : '');
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const TIPOS_REPOSICAO = { OUTRA_TURMA: 1, DIA_ESPECIAL: 2 };
const ROTULO_TIPO = { OUTRA_TURMA: 'Em outra turma', DIA_ESPECIAL: 'Em um dia especial' };

class ErroPauta extends Error {
	constructor(status, mensagem, extra = {}) {
		super(mensagem);
		this.status = status;
		this.extra = extra;
	}
}

function falha(res, erro, mensagem) {
	const codigo = erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
	if (['ER_BAD_DB_ERROR', 'ER_NO_SUCH_TABLE'].includes(codigo)) return res.status(503).json({ message: cadastros.SEM_BANCO });
	if (erro instanceof ErroPauta) {
		const erros = erro.extra.erros || [erro.message];
		return res.status(erro.status).json({ message: erro.message, erros, ...erro.extra });
	}
	if (erro && erro.status === 422) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`${mensagem}:`, erro);
	return res.status(500).json({ message: `${mensagem}.` });
}

/** Permissão conferida dentro da ação (quando depende do que a pauta é): 403 com o caminho de liberação. */
async function exigirAqui(req, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return;
	throw new ErroPauta(403, mensagemPermissao(codigo), { permissao: codigo, success: false });
}

/** Aula pelo código, respeitando as empresas liberadas (null = 404). */
async function aulaDa(req, codigo, transaction) {
	await def.preparar(ctx());
	const restricao = await filiais.condicao(req, def.EMPRESA());
	const [p] = await consultar(`SELECT ${def.select(ctx())}, p.LIG_ID_TURMA turma_id, t.TURMA_ORIGEM_ID turma_origem, IFNULL(p.OBS, '') obs
		FROM ${PED()}.pauta p ${def.joins(ctx())} WHERE p.ID_PAUTA = :codigo ${restricao}`, { codigo }, transaction);
	if (!p) return null;
	def.detalhar(p);
	return p;
}
const naoEncontrada = () => new ErroPauta(404, 'Aula (pauta) não encontrada.');

/** Resumo da aula para o histórico. */
async function paraLog(consultar2, codigo) {
	const [r] = await consultar2(`SELECT IF(p.SITUACAO_PAUTA = 'True', 'Lançada', 'Prevista') situacao, DATE_FORMAT(p.AULA_DATA, '%d/%m/%Y') data,
		IFNULL(v.NOME, '') professor, IFNULL(p.JUSTIFICATIVA, '') justificativa_professor, IF(p.SITUACAO_DISCIPLINA = 'True', 'Sim', 'Não') disciplina,
		(SELECT COUNT(*) FROM ${PED()}.pauta_aula x WHERE x.LIG_ID_PAUTA = p.ID_PAUTA AND x.PRESENCA = 'True') presentes,
		(SELECT COUNT(*) FROM ${PED()}.pauta_aula x WHERE x.LIG_ID_PAUTA = p.ID_PAUTA AND x.PRESENCA <> 'True') faltas,
		(SELECT GROUP_CONCAT(ac.DESCRICAO ORDER BY ac.PRIORIDADE SEPARATOR '; ') FROM ${PED()}.pauta_conteudo pc JOIN ${PED()}.aula_conteudo ac ON ac.ID_CONTEUDO = pc.LIG_ID_CONTEUDO WHERE pc.LIG_ID_PAUTA = p.ID_PAUTA) conteudos,
		IFNULL(p.OBS, '') diario
		FROM ${PED()}.pauta p LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = p.LIG_ID_PROFESSOR WHERE p.ID_PAUTA = :codigo`, { codigo });
	if (!r) return {};
	return { ...r, presentes: String(r.presentes), faltas: String(r.faltas), conteudos: r.conteudos || '', diario: chamada.rtfParaTexto(r.diario) };
}

/** Conteúdos programáticos da disciplina (aulas e conteúdos), com o que já foi dado na turma e nesta aula. */
async function conteudosDa(consultar2, { disciplina, turma, pauta }) {
	return consultar2(`SELECT ac.ID_CONTEUDO codigo, ac.DESCRICAO descricao, a.ID_AULA aula, a.DESCRICAO nome_aula, a.PRIORIDADE ordem_aula, ac.PRIORIDADE ordem,
		EXISTS (SELECT 1 FROM ${PED()}.pauta_conteudo pc WHERE pc.LIG_ID_PAUTA = :pauta AND pc.LIG_ID_CONTEUDO = ac.ID_CONTEUDO) nesta,
		(SELECT DATE_FORMAT(MAX(po.AULA_DATA), '%Y-%m-%d') FROM ${PED()}.pauta_conteudo pc JOIN ${PED()}.pauta po ON po.ID_PAUTA = pc.LIG_ID_PAUTA
			WHERE pc.LIG_ID_CONTEUDO = ac.ID_CONTEUDO AND po.LIG_ID_TURMA = :turma AND po.ID_PAUTA <> :pauta AND po.SITUACAO_PAUTA = 'True') dado_em
		FROM ${PED()}.aula a JOIN ${PED()}.aula_conteudo ac ON ac.LIG_ID_AULA = a.ID_AULA
		WHERE a.LIG_ID_DISCIPLINA = :disciplina ORDER BY a.PRIORIDADE, a.ID_AULA, ac.PRIORIDADE, ac.ID_CONTEUDO`, { disciplina, turma, pauta });
}

/** Reposições agendadas para esta turma no dia da aula (a presença é marcada na chamada desta aula). */
async function reposicoesDoDia(consultar2, { turma, data }) {
	if (!data) return [];
	return consultar2(`SELECT r.ID_REPOSICAO reposicao, pa.LIG_ID_CONTRATO contrato, IFNULL(c.NOME, '') nome,
		IFNULL(tor.DESCRICAO, '') turma_origem, DATE_FORMAT(po.AULA_DATA, '%Y-%m-%d') data_aula_perdida, IFNULL(d.DESCRICAO, '') disciplina,
		IF(r.PRESENCA = 'True', 'S', IF(r.PRESENCA = 'False', 'N', '')) presente
		FROM ${PED()}.pauta_aula_reposicao r
		JOIN ${PED()}.pauta_aula pa ON pa.ID_CONTROLE = r.LIG_ID_PAUTA_AULA
		JOIN ${PED()}.pauta po ON po.ID_PAUTA = pa.LIG_ID_PAUTA
		LEFT JOIN ${PED()}.turma tor ON tor.ID_TURMA = po.LIG_ID_TURMA
		LEFT JOIN ${PED()}.disciplina d ON d.ID_DISCIPLINA = po.LIG_ID_DISCIPLINA
		LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
		WHERE r.LIG_ID_TURMA = :turma AND r.DATA_REPOSICAO = :data ORDER BY c.NOME`, { turma, data });
}

/** GET /pauta/:id/lancamento — o que a tela de lançamento precisa. */
async function lancamento(req, res) {
	try {
		const aula = await aulaDa(req, codigoDe(req.params.id));
		if (!aula) throw naoEncontrada();
		const dataAula = aula.data || hoje();
		const [gravados, elegiveis, conteudos, reposicoes, horario, podeData, podeLancar, podeAlterar] = await Promise.all([
			consultar(`SELECT pa.ID_CONTROLE controle, pa.LIG_ID_CONTRATO contrato, pa.LIG_ID_ALUNO aluno, IFNULL(c.NOME, '') nome,
				IF(pa.PRESENCA = 'True', 'S', 'N') presente, IF(pa.FALTA_JUSTIFICADA = 'True', 'S', 'N') justificada, IFNULL(pa.FALTA_JUSTIFICATIVA, '') justificativa,
				IF(pa.REPOSICAO = 'True' OR r.ID_REPOSICAO IS NOT NULL, 'S', 'N') com_reposicao,
				r.ID_REPOSICAO reposicao, IF(r.TIPO_REPOSICAO = 1, 'OUTRA_TURMA', IF(r.TIPO_REPOSICAO = 2, 'DIA_ESPECIAL', NULL)) tipo_reposicao,
				DATE_FORMAT(r.DATA_REPOSICAO, '%Y-%m-%d') data_reposicao, TIME_FORMAT(r.HORA_INICIO, '%H:%i') hora_reposicao,
				IF(r.PRESENCA = 'True', 'S', IF(r.PRESENCA = 'False', 'N', '')) presente_reposicao, IFNULL(tr.DESCRICAO, '') turma_reposicao,
				IFNULL(pa.FALTAS_CONSECUTIVAS, 0) faltas_consecutivas, IFNULL(pa.EVASAO, 'N') evasao,
				IFNULL(TRIM(st.DESCRICAO), '') nome_status, IFNULL(st.COR, 0) cor_status
				FROM ${PED()}.pauta_aula pa LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
				LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = pa.LIG_ID_CONTRATO LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = o.STATUS
				LEFT JOIN ${PED()}.pauta_aula_reposicao r ON r.ID_REPOSICAO = (SELECT MAX(r2.ID_REPOSICAO) FROM ${PED()}.pauta_aula_reposicao r2 WHERE r2.LIG_ID_PAUTA_AULA = pa.ID_CONTROLE)
				LEFT JOIN ${PED()}.turma tr ON tr.ID_TURMA = r.LIG_ID_TURMA
				WHERE pa.LIG_ID_PAUTA = :pauta ORDER BY c.NOME`, { pauta: aula.codigo }),
			chamada.elegiveis(consultar, ctx(), { turma: aula.turma, disciplina: aula.disciplina, data: dataAula }),
			conteudosDa(consultar, { disciplina: aula.disciplina, turma: aula.turma, pauta: aula.codigo }),
			reposicoesDoDia(consultar, { turma: aula.turma, data: dataAula }),
			consultar(`SELECT IFNULL(s.DESCRICAO, '') sala, TIME_FORMAT(h.HORA_INICIAL, '%H:%i') inicio, TIME_FORMAT(h.HORA_FINAL, '%H:%i') fim
				FROM ${PED()}.turma_horario h LEFT JOIN ${PED()}.sala s ON s.ID_SALA = h.LIG_ID_SALA
				WHERE h.LIG_ID_TURMA = :turma AND UPPER(h.DIA_SEMANA) = :dia ORDER BY ABS(TIME_TO_SEC(TIMEDIFF(h.HORA_INICIAL, :hora))) LIMIT 1`,
			{ turma: aula.turma, dia: aula.dia_semana || '', hora: `${aula.hora || '00:00'}:00` }),
			helper.verificarPermissao('183.01', req.userId).catch(() => false),
			helper.verificarPermissao('1059.02', req.userId).catch(() => false),
			helper.verificarPermissao('181.01', req.userId).catch(() => false),
		]);
		// Na alteração: os gravados e, marcados como novos, os que passaram a entrar na turma depois
		const naChamada = new Set(gravados.map((g) => Number(g.contrato)));
		const alunos = aula.situacao === 'LANCADA'
			? [...gravados.map((g) => ({ ...g, novo: 'N' })), ...elegiveis.filter((e) => !naChamada.has(Number(e.contrato))).map((e) => ({ ...e, presente: '', novo: 'S' }))]
			: elegiveis.map((e) => ({ ...e, presente: '', novo: 'N' }));
		res.json({
			aula: { ...aula, obs: undefined, diario: chamada.rtfParaTexto(aula.obs), sala: horario[0] ? horario[0].sala : '' },
			alunos: alunos.sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')),
			conteudos: conteudos.map((c) => ({ ...c, nesta: Number(c.nesta) === 1 ? 'S' : 'N' })),
			reposicoes,
			permissoes: { alterar_data: !!podeData, lancar: !!podeLancar, alterar: !!podeAlterar },
			hoje: hoje(),
		});
	} catch (erro) {
		falha(res, erro, 'Erro ao carregar a chamada da aula');
	}
}

/**
 * PUT /pauta/:id/chamada — { data, professor, justificativa_professor, diario, presencas: [{ contrato, presente: S|N }],
 * conteudos: [codigo], reposicoes: [{ reposicao, presente: S|N }], finalizar_disciplina: bool }.
 */
async function gravarChamada(req, res) {
	try {
		const codigo = codigoDe(req.params.id);
		const aula = await aulaDa(req, codigo);
		if (!aula) throw naoEncontrada();
		const nova = aula.situacao !== 'LANCADA';
		await exigirAqui(req, nova ? '1059.02' : '181.01');
		if (aula.disciplina_finalizada === 'S') throw new ErroPauta(422, `A disciplina ${aula.nome_disciplina} já foi finalizada nesta turma. Estorne a finalização para lançar ou alterar a chamada.`);

		const b = req.body || {};
		const problemas = [];
		// Data da aula: não pode ser futura; mudar a data exige 183.01
		const dataNova = String(b.data || aula.data || '').slice(0, 10);
		if (!dataValida(dataNova)) problemas.push('Informe a data da aula');
		else if (dataNova > hoje()) problemas.push('A data da aula não pode ser depois de hoje');
		const mudouData = dataValida(dataNova) && dataNova !== aula.data;
		if (mudouData) await exigirAqui(req, '183.01');

		// Professor: trocar exige justificativa
		const professor = parseInt(b.professor, 10) || 0;
		let justificativaProfessor = String(b.justificativa_professor || '').trim();
		if (!professor) problemas.push('Escolha o professor da aula');
		else {
			const [v] = await consultar(`SELECT CODIGO FROM ${PUB()}.cad_vend WHERE CODIGO = :p`, { p: professor });
			if (!v) problemas.push(`O professor ${professor} não existe`);
		}
		const trocouProfessor = professor && professor !== aula.professor;
		if (trocouProfessor && !justificativaProfessor) problemas.push('Informe a justificativa da troca de professor');
		if (justificativaProfessor.length > 100) problemas.push('A justificativa da troca de professor deve ter até 100 caracteres');
		if (!trocouProfessor) justificativaProfessor = aula.justificativa_professor || '';

		// Diário: o desktop grava em RTF; só regrava quando o texto mudou (assim o RTF do desktop não se perde)
		const diarioAtual = chamada.rtfParaTexto(aula.obs);
		const diario = String(b.diario === undefined || b.diario === null ? diarioAtual : b.diario).trim();
		const mudouDiario = diario !== diarioAtual.trim();
		if (diario.length > 20000) problemas.push('O diário de classe deve ter até 20.000 caracteres');

		// Alunos: os gravados e os que entram na chamada na data
		const gravados = await consultar(`SELECT pa.ID_CONTROLE id, pa.LIG_ID_CONTRATO contrato, pa.LIG_ID_ALUNO aluno, pa.PRESENCA presenca,
			EXISTS (SELECT 1 FROM ${PED()}.pauta_aula_reposicao r WHERE r.LIG_ID_PAUTA_AULA = pa.ID_CONTROLE) com_reposicao
			FROM ${PED()}.pauta_aula pa WHERE pa.LIG_ID_PAUTA = :codigo`, { codigo });
		const elegiveis = dataValida(dataNova) ? await chamada.elegiveis(consultar, ctx(), { turma: aula.turma, disciplina: aula.disciplina, data: dataNova }) : [];
		const permitidos = new Map();
		gravados.forEach((g) => permitidos.set(Number(g.contrato), { aluno: Number(g.aluno), gravado: g }));
		elegiveis.forEach((e) => { if (!permitidos.has(Number(e.contrato))) permitidos.set(Number(e.contrato), { aluno: Number(e.aluno), nome: e.nome }); });
		if (!permitidos.size) problemas.push('Nenhum aluno entra na chamada desta aula (contratos ativos na turma na data, com status que aparece na pauta)');

		const presencas = new Map();
		for (const p of Array.isArray(b.presencas) ? b.presencas : []) {
			const contrato = parseInt(p && p.contrato, 10) || 0;
			const v = String((p && p.presente) || '').toUpperCase();
			if (!permitidos.has(contrato)) { problemas.push(`O contrato ${contrato} não faz parte da chamada desta aula`); continue; }
			if (!['S', 'N'].includes(v)) continue;
			presencas.set(contrato, v);
		}
		const semMarcar = [...permitidos.entries()].filter(([c, x]) => x.gravado || elegiveis.some((e) => Number(e.contrato) === c)).filter(([c]) => !presencas.has(c));
		// Gravados sempre precisam de presença; novos elegíveis também (o desktop exigia todos marcados)
		if (semMarcar.length) problemas.push(`Marque presente ou falta de todos os alunos (${semMarcar.length} sem marcar)`);
		for (const g of gravados) {
			const novo = presencas.get(Number(g.contrato));
			if (novo && Number(g.com_reposicao) === 1 && (novo === 'S') !== (g.presenca === 'True')) {
				problemas.push(`O contrato ${g.contrato} tem reposição agendada para esta falta: exclua a reposição antes de mudar a presença`);
			}
		}

		// Conteúdos da disciplina
		const conteudosDaDisciplina = new Set((await conteudosDa(consultar, { disciplina: aula.disciplina, turma: aula.turma, pauta: codigo })).map((c) => Number(c.codigo)));
		const conteudos = [...new Set((Array.isArray(b.conteudos) ? b.conteudos : []).map((c) => parseInt(c, 10) || 0))];
		const estranhos = conteudos.filter((c) => !conteudosDaDisciplina.has(c));
		if (estranhos.length) problemas.push(`Conteúdo que não é da disciplina da aula: ${estranhos.join(', ')}`);
		if (!conteudos.length && !diario.trim()) problemas.push('Marque os conteúdos dados na aula ou escreva o diário de classe');

		// Presença nas reposições do dia (desta turma)
		const reposicoesDia = await reposicoesDoDia(consultar, { turma: aula.turma, data: dataNova });
		const idsReposicao = new Set(reposicoesDia.map((r) => Number(r.reposicao)));
		const presencaReposicao = [];
		for (const r of Array.isArray(b.reposicoes) ? b.reposicoes : []) {
			const id = parseInt(r && r.reposicao, 10) || 0;
			const v = String((r && r.presente) || '').toUpperCase();
			if (!idsReposicao.has(id)) { problemas.push(`A reposição ${id} não é desta turma neste dia`); continue; }
			if (['S', 'N'].includes(v)) presencaReposicao.push({ id, presenca: v === 'S' ? 'True' : 'False' });
		}
		if (b.finalizar_disciplina) await exigirAqui(req, '1059.04');
		if (problemas.length) throw new ErroPauta(422, problemas.join('; '), { erros: problemas });

		const antes = nova ? null : await paraLog(consultar, codigo);
		const resultado = await principal.transaction(async (t) => {
			const c = ctxT(t);
			await c.executar(`UPDATE ${PED()}.pauta SET SITUACAO_PAUTA = 'True', AULA_DATA = :data, LIG_ID_PROFESSOR = :professor, JUSTIFICATIVA = :justificativa,
				${mudouDiario ? 'OBS = :diario,' : ''} DATA_ALTERACAO = CURDATE() WHERE ID_PAUTA = :codigo`,
			{ codigo, data: dataNova, professor, justificativa: justificativaProfessor || null, diario: diario || null });
			// Chamada: altera os gravados e inclui os novos
			const porContrato = new Map(gravados.map((g) => [Number(g.contrato), g]));
			for (const [contrato, v] of presencas) {
				const g = porContrato.get(contrato);
				const presenca = v === 'S' ? 'True' : 'False';
				if (g) {
					if (g.presenca !== presenca) {
						await c.executar(`UPDATE ${PED()}.pauta_aula SET PRESENCA = :presenca${presenca === 'True' ? ", FALTA_JUSTIFICADA = 'False', FALTA_JUSTIFICATIVA = NULL" : ''} WHERE ID_CONTROLE = :id`, { id: g.id, presenca });
					}
				} else {
					await c.executar(`INSERT INTO ${PED()}.pauta_aula (LIG_ID_CONTRATO, LIG_ID_PAUTA, LIG_ID_ALUNO, PRESENCA) VALUES (:contrato, :codigo, :aluno, :presenca)`,
						{ contrato, codigo, aluno: permitidos.get(contrato).aluno, presenca });
				}
			}
			// Conteúdos: os marcados ficam, os desmarcados saem
			await c.executar(`DELETE FROM ${PED()}.pauta_conteudo WHERE LIG_ID_PAUTA = :codigo${conteudos.length ? ' AND LIG_ID_CONTEUDO NOT IN (:conteudos)' : ''}`, { codigo, conteudos });
			for (const conteudo of conteudos) {
				await c.executar(`INSERT INTO ${PED()}.pauta_conteudo (LIG_ID_PAUTA, LIG_ID_CONTEUDO, SITUACAO)
					SELECT :codigo, :conteudo, 'True' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM ${PED()}.pauta_conteudo x WHERE x.LIG_ID_PAUTA = :codigo AND x.LIG_ID_CONTEUDO = :conteudo)`, { codigo, conteudo });
			}
			for (const r of presencaReposicao) {
				await c.executar(`UPDATE ${PED()}.pauta_aula_reposicao SET PRESENCA = :presenca, DATA_ALTERACAO = CURDATE() WHERE ID_REPOSICAO = :id`, r);
			}
			// Faltas, status dos contratos, frequência e status da turma
			const params = await chamada.parametros(c.consultar, PED(), aula.empresa);
			const contratos = new Set([...presencas.keys()]);
			const repContratos = presencaReposicao.length
				? await c.consultar(`SELECT DISTINCT pa.LIG_ID_CONTRATO contrato FROM ${PED()}.pauta_aula_reposicao r JOIN ${PED()}.pauta_aula pa ON pa.ID_CONTROLE = r.LIG_ID_PAUTA_AULA WHERE r.ID_REPOSICAO IN (:ids)`, { ids: presencaReposicao.map((r) => r.id) })
				: [];
			repContratos.forEach((r) => contratos.add(Number(r.contrato)));
			const mudancas = [];
			for (const contrato of contratos) {
				const m = await chamada.recalcularContrato(c, { contrato, params, pauta: presencas.has(contrato) ? codigo : null, usuario: req.userId, origem: `chamada da turma ${aula.nome_turma} em ${dataBr(dataNova)} (pauta ${codigo})` });
				if (m) mudancas.push(m);
			}
			await chamada.recalcularFrequencia(c, { pauta: codigo, turma: aula.turma });
			if (b.finalizar_disciplina) await c.executar(`UPDATE ${PED()}.pauta SET SITUACAO_DISCIPLINA = 'True' WHERE LIG_ID_TURMA = :turma AND LIG_ID_DISCIPLINA = :disciplina`, { turma: aula.turma, disciplina: aula.disciplina });
			let prePautaNova = null;
			if (b.finalizar_disciplina && b.apagar_previstas) {
				prePautaNova = await prePauta.gerar({ banco: principal, transaction: t, PED: PED(), turma: aula.turma, empresaSql: cadastros.DEFINICOES.turmas.EMPRESA(PED()) });
			}
			const statusTurma = await chamada.atualizarStatusTurma(c, { turma: aula.turma, params });
			return { mudancas, statusTurma, prePautaNova };
		});

		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: nova ? 'I' : 'A', antes, depois: await paraLog(consultar, codigo),
			descricao: `${nova ? 'Lançou' : 'Alterou'} a chamada de ${aula.nome_turma} - ${aula.nome_disciplina} (${dataBr(dataNova)})${mudouData ? `; data da aula de ${dataBr(aula.data)} para ${dataBr(dataNova)}` : ''}`,
		});
		const turmaDepois = resultado.statusTurma ? await consultar(`SELECT IFNULL(TRIM(DESCRICAO), '') nome FROM ${PUB()}.cad_status WHERE CODIGO = :s`, { s: resultado.statusTurma.para }) : [];
		res.json({
			message: nova ? 'Chamada lançada.' : 'Chamada alterada.',
			codigo, mudancas_status: resultado.mudancas,
			status_turma: resultado.statusTurma ? { ...resultado.statusTurma, nome: turmaDepois[0] ? turmaDepois[0].nome : '' } : null,
			pre_pauta: resultado.prePautaNova,
		});
	} catch (erro) {
		falha(res, erro, 'Erro ao gravar a chamada. Nada foi gravado');
	}
}

/** DELETE /pauta/:id/chamada — a aula volta a prevista; status e faltas dos contratos são refeitos (180.01 na rota). */
async function excluirChamada(req, res) {
	try {
		const codigo = codigoDe(req.params.id);
		const aula = await aulaDa(req, codigo);
		if (!aula) throw naoEncontrada();
		if (aula.situacao !== 'LANCADA') throw new ErroPauta(422, 'Esta aula ainda não tem chamada lançada.');
		if (aula.disciplina_finalizada === 'S') throw new ErroPauta(422, `A disciplina ${aula.nome_disciplina} já foi finalizada nesta turma. Estorne a finalização para excluir a chamada.`);
		const antes = await paraLog(consultar, codigo);
		const resultado = await principal.transaction(async (t) => {
			const c = ctxT(t);
			const contratos = (await c.consultar(`SELECT LIG_ID_CONTRATO contrato FROM ${PED()}.pauta_aula WHERE LIG_ID_PAUTA = :codigo`, { codigo })).map((x) => Number(x.contrato));
			const [{ reposicoes }] = await c.consultar(`SELECT COUNT(*) reposicoes FROM ${PED()}.pauta_aula_reposicao r JOIN ${PED()}.pauta_aula pa ON pa.ID_CONTROLE = r.LIG_ID_PAUTA_AULA WHERE pa.LIG_ID_PAUTA = :codigo`, { codigo });
			await c.executar(`DELETE FROM ${PED()}.pauta_conteudo WHERE LIG_ID_PAUTA = :codigo`, { codigo });
			await c.executar(`DELETE FROM ${PED()}.pauta_aula WHERE LIG_ID_PAUTA = :codigo`, { codigo });
			await c.executar(`UPDATE ${PED()}.pauta SET SITUACAO_PAUTA = 'False', DATA_ALTERACAO = NULL, OBS = NULL, FREQUENTE = 0, EVASAO = 0 WHERE ID_PAUTA = :codigo`, { codigo });
			const params = await chamada.parametros(c.consultar, PED(), aula.empresa);
			const mudancas = [];
			for (const contrato of contratos) {
				const m = await chamada.recalcularContrato(c, { contrato, params, usuario: req.userId, origem: `chamada excluída da turma ${aula.nome_turma} em ${dataBr(aula.data)} (pauta ${codigo})` });
				if (m) mudancas.push(m);
			}
			await chamada.recalcularFrequencia(c, { turma: aula.turma });
			return { mudancas, reposicoes: Number(reposicoes) || 0 };
		});
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'E', antes, descricao: `Excluiu a chamada de ${aula.nome_turma} - ${aula.nome_disciplina} (${dataBr(aula.data)}): a aula voltou a prevista` });
		res.json({ message: 'Chamada excluída: a aula voltou a prevista.', mudancas_status: resultado.mudancas, reposicoes_excluidas: resultado.reposicoes });
	} catch (erro) {
		falha(res, erro, 'Erro ao excluir a chamada. Nada foi excluído');
	}
}

/** POST /pauta/:id/disciplina/finalizar { apagar_previstas } e /estornar (1059.04 na rota). */
function disciplina(finalizar) {
	return async (req, res) => {
		try {
			const codigo = codigoDe(req.params.id);
			const aula = await aulaDa(req, codigo);
			if (!aula) throw naoEncontrada();
			if (finalizar && aula.disciplina_finalizada === 'S') throw new ErroPauta(422, 'A disciplina já está finalizada nesta turma.');
			if (!finalizar && aula.disciplina_finalizada !== 'S') throw new ErroPauta(422, 'A disciplina não está finalizada nesta turma.');
			if (finalizar) {
				const [{ lancadas }] = await consultar(`SELECT COUNT(*) lancadas FROM ${PED()}.pauta WHERE LIG_ID_TURMA = :turma AND LIG_ID_DISCIPLINA = :disciplina AND SITUACAO_PAUTA = 'True'`, { turma: aula.turma, disciplina: aula.disciplina });
				if (!Number(lancadas)) throw new ErroPauta(422, 'Só dá para finalizar a disciplina depois de lançar ao menos uma aula dela nesta turma.');
			}
			const apagar = finalizar ? !!(req.body && req.body.apagar_previstas) : true;
			const resultado = await principal.transaction(async (t) => {
				const c = ctxT(t);
				await c.executar(`UPDATE ${PED()}.pauta SET SITUACAO_DISCIPLINA = :s WHERE LIG_ID_TURMA = :turma AND LIG_ID_DISCIPLINA = :disciplina`,
					{ s: finalizar ? 'True' : 'False', turma: aula.turma, disciplina: aula.disciplina });
				let pre = null;
				if (apagar) pre = await prePauta.gerar({ banco: principal, transaction: t, PED: PED(), turma: aula.turma, empresaSql: cadastros.DEFINICOES.turmas.EMPRESA(PED()) });
				const params = await chamada.parametros(c.consultar, PED(), aula.empresa);
				const statusTurma = await chamada.atualizarStatusTurma(c, { turma: aula.turma, params });
				return { pre, statusTurma };
			});
			await auditoria.registrar(req, {
				...LOG, registroId: codigo, acao: 'A', antes: { disciplina: finalizar ? 'Não' : 'Sim' }, depois: { disciplina: finalizar ? 'Sim' : 'Não' },
				descricao: `${finalizar ? 'Finalizou' : 'Estornou a finalização de'} ${aula.nome_disciplina} na turma ${aula.nome_turma}${resultado.pre ? `; pré-pauta recalculada (${resultado.pre.geradas} aula(s) prevista(s))` : ''}`,
			});
			res.json({ message: finalizar ? 'Disciplina finalizada.' : 'Finalização estornada.', pre_pauta: resultado.pre, status_turma: resultado.statusTurma });
		} catch (erro) {
			falha(res, erro, finalizar ? 'Erro ao finalizar a disciplina' : 'Erro ao estornar a finalização');
		}
	};
}

/** Linha da chamada (aluno) da aula; null = 404. */
async function linhaDa(aula, controle) {
	const [l] = await consultar(`SELECT pa.ID_CONTROLE id, pa.LIG_ID_CONTRATO contrato, pa.LIG_ID_ALUNO aluno, IFNULL(c.NOME, '') nome, pa.PRESENCA presenca,
		pa.FALTA_JUSTIFICADA justificada, IFNULL(pa.FALTA_JUSTIFICATIVA, '') justificativa,
		(SELECT MAX(r.ID_REPOSICAO) FROM ${PED()}.pauta_aula_reposicao r WHERE r.LIG_ID_PAUTA_AULA = pa.ID_CONTROLE) reposicao
		FROM ${PED()}.pauta_aula pa LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
		WHERE pa.ID_CONTROLE = :controle AND pa.LIG_ID_PAUTA = :pauta`, { controle, pauta: aula.codigo });
	return l || null;
}

async function recalcularUm(aula, contrato, req, t) {
	const c = ctxT(t);
	const params = await chamada.parametros(c.consultar, PED(), aula.empresa);
	const m = await chamada.recalcularContrato(c, { contrato, params, usuario: req.userId, origem: `pauta ${aula.codigo} da turma ${aula.nome_turma} (justificativa ou reposição)` });
	await chamada.recalcularFrequencia(c, { turma: aula.turma });
	return m;
}

/** PUT /pauta/:id/chamada/:controle/justificativa { justificativa } e DELETE (retira) — 1059.05 na rota. */
function justificativa(justificar) {
	return async (req, res) => {
		try {
			const aula = await aulaDa(req, codigoDe(req.params.id));
			if (!aula) throw naoEncontrada();
			const linha = await linhaDa(aula, parseInt(req.params.controle, 10) || 0);
			if (!linha) throw new ErroPauta(404, 'Aluno não encontrado na chamada desta aula.');
			const texto = String((req.body && req.body.justificativa) || '').trim();
			if (justificar) {
				if (linha.presenca === 'True') throw new ErroPauta(422, 'O aluno está presente nesta aula: só falta pode ser justificada.');
				if (linha.reposicao) throw new ErroPauta(422, 'Esta falta tem reposição agendada: a reposição já trata a falta.');
				if (!texto) throw new ErroPauta(422, 'Informe a justificativa da falta.');
				if (texto.length > 100) throw new ErroPauta(422, 'A justificativa deve ter até 100 caracteres.');
			} else if (linha.justificada !== 'True') throw new ErroPauta(422, 'Esta falta não está justificada.');
			const mudanca = await principal.transaction(async (t) => {
				await chamada.executarCom(principal, t)(`UPDATE ${PED()}.pauta_aula SET FALTA_JUSTIFICADA = :j, FALTA_JUSTIFICATIVA = :texto WHERE ID_CONTROLE = :id`,
					{ id: linha.id, j: justificar ? 'True' : 'False', texto: justificar ? texto : null });
				return recalcularUm(aula, Number(linha.contrato), req, t);
			});
			await auditoria.registrar(req, {
				...LOG, registroId: aula.codigo, acao: 'A', antes: { justificativa: linha.justificada === 'True' ? linha.justificativa : '' }, depois: { justificativa: justificar ? texto : '' },
				descricao: `${justificar ? 'Justificou' : 'Retirou a justificativa d'}a falta de ${linha.nome} (contrato ${linha.contrato}) em ${aula.nome_turma} - ${aula.nome_disciplina} (${dataBr(aula.data)})`,
			});
			// Também no histórico da linha do aluno (tela Aluno x presença)
			await auditoria.registrar(req, {
				tabela: 'pauta_aula', entidade: 'Presença do aluno', rotulos: { justificativa: 'Falta justificada' }, registroId: linha.id, acao: 'A',
				antes: { justificativa: linha.justificada === 'True' ? linha.justificativa : '' }, depois: { justificativa: justificar ? texto : '' },
				descricao: `${justificar ? 'Justificou' : 'Retirou a justificativa d'}a falta de ${linha.nome} (contrato ${linha.contrato}) em ${aula.nome_turma} - ${aula.nome_disciplina} (${dataBr(aula.data)})`,
			});
			res.json({ message: justificar ? 'Falta justificada.' : 'Justificativa retirada.', mudanca_status: mudanca });
		} catch (erro) {
			falha(res, erro, 'Erro ao gravar a justificativa da falta');
		}
	};
}

/** Registro automático no histórico de observação do aluno (como o desktop ao excluir reposição). */
async function observacaoAutomatica(executar, { aluno, usuario, mensagem }) {
	await executar(`INSERT INTO ${PUB()}.cad_clie_auditoria (LIG_ID_CLIENTE, LIG_ID_USUARIO, REGISTRO, STATUS, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
		VALUES (:aluno, :usuario, 'True', 'REPOSIÇÃO AULA', :mensagem, CURDATE(), CURTIME())`, { aluno, usuario: Number(usuario) || 0, mensagem });
}

/* ===================== reposição (também usada pela tela Reposições, reposicao_acoes.js) ===================== */

const LOG_REPOSICAO = {
	tabela: 'pauta_aula_reposicao', entidade: 'Reposição de aula',
	rotulos: {
		aluno: 'Aluno', aula_perdida: 'Aula perdida', tipo: 'Onde repor', turma: 'Turma da reposição', data: 'Data da reposição',
		horario: 'Horário', professor: 'Professor', sala: 'Sala', justificativa: 'Observação', presenca: 'Presença na reposição',
	},
};
const ROTULO_PRESENCA = { True: 'Compareceu', False: 'Faltou', null: 'Aguardando' };

/** Reposição como aparece no histórico (rótulos de LOG_REPOSICAO). */
async function reposicaoParaLog(id, transaction) {
	const [r] = await consultar(`SELECT IFNULL(c.NOME, '') aluno, CONCAT(DATE_FORMAT(p.AULA_DATA, '%d/%m/%Y'), ' - ', IFNULL(t.DESCRICAO, ''), ' - ', IFNULL(d.DESCRICAO, '')) aula_perdida,
		r.TIPO_REPOSICAO tipo, IFNULL(tr.DESCRICAO, '') turma, DATE_FORMAT(r.DATA_REPOSICAO, '%d/%m/%Y') data,
		CONCAT(TIME_FORMAT(r.HORA_INICIO, '%H:%i'), ' às ', TIME_FORMAT(r.HORA_FIM, '%H:%i')) horario, IFNULL(v.NOME, '') professor, IFNULL(s.DESCRICAO, '') sala,
		IFNULL(r.JUSTIFICATIVA, '') justificativa, r.PRESENCA presenca
		FROM ${PED()}.pauta_aula_reposicao r
		JOIN ${PED()}.pauta_aula pa ON pa.ID_CONTROLE = r.LIG_ID_PAUTA_AULA
		JOIN ${PED()}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA
		LEFT JOIN ${PED()}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA
		LEFT JOIN ${PED()}.disciplina d ON d.ID_DISCIPLINA = p.LIG_ID_DISCIPLINA
		LEFT JOIN ${PED()}.turma tr ON tr.ID_TURMA = r.LIG_ID_TURMA
		LEFT JOIN ${PED()}.sala s ON s.ID_SALA = r.LIG_ID_SALA
		LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = r.LIG_ID_PROFESSOR
		LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
		WHERE r.ID_REPOSICAO = :id`, { id }, transaction);
	if (!r) return {};
	return {
		...r, tipo: Number(r.tipo) === 1 ? ROTULO_TIPO.OUTRA_TURMA : ROTULO_TIPO.DIA_ESPECIAL,
		justificativa: chamada.rtfParaTexto(r.justificativa), presenca: ROTULO_PRESENCA[String(r.presenca)] || ROTULO_PRESENCA.null,
	};
}

/** Histórico da reposição (Parâmetros > Log de usuário e a tela Reposições). Falha no log não desfaz a operação. */
async function logReposicao(req, { id, acao, antes, depois, descricao }) {
	await auditoria.registrar(req, { ...LOG_REPOSICAO, registroId: id, acao, antes, depois, descricao });
}

/** Aulas (do programa da disciplina) dadas na aula perdida: a turma de destino não pode já ter dado nenhuma delas. */
const AULAS_DA_PAUTA = () => `SELECT ac2.LIG_ID_AULA FROM ${PED()}.pauta_conteudo pc2 JOIN ${PED()}.aula_conteudo ac2 ON ac2.ID_CONTEUDO = pc2.LIG_ID_CONTEUDO WHERE pc2.LIG_ID_PAUTA = :pauta`;
const JA_DADA = (turmaSql) => `(SELECT DATE_FORMAT(MAX(px.AULA_DATA), '%Y-%m-%d') FROM ${PED()}.pauta px
	JOIN ${PED()}.pauta_conteudo pcx ON pcx.LIG_ID_PAUTA = px.ID_PAUTA JOIN ${PED()}.aula_conteudo acx ON acx.ID_CONTEUDO = pcx.LIG_ID_CONTEUDO
	WHERE px.LIG_ID_TURMA = ${turmaSql} AND px.SITUACAO_PAUTA = 'True' AND acx.LIG_ID_AULA IN (${AULAS_DA_PAUTA()}))`;

/** Status de turma que recebem reposição (Parâmetros do Pedagógico: status 01 "em formação" e 02 "em andamento"). */
async function statusQueRecebem(empresa) {
	const params = await chamada.parametros(consultar, PED(), empresa);
	const codigos = params ? [params.t01, params.t02].map(Number).filter(Boolean) : [];
	if (!codigos.length) return { codigos, nomes: '' };
	const lista = await consultar(`SELECT CODIGO, TRIM(DESCRICAO) nome FROM ${PUB()}.cad_status WHERE CODIGO IN (:codigos)`, { codigos }).catch(() => []);
	return { codigos, nomes: lista.map((s) => s.nome).join(' ou ') };
}

/**
 * Conflitos de agenda (aviso, não bloqueia): professor ou sala com outra reposição ou com aula da pauta (prevista ou
 * lançada) no mesmo dia e horário. A turma de destino da própria reposição não conta (o aluno assiste a aula dela).
 */
async function conflitosReposicao({ data, inicio, fim, professor, sala, turma = 0, ignorar = 0 }) {
	if (!dataValida(data) || !horaValida(inicio) || !horaValida(fim) || (!professor && !sala)) return [];
	const rep = { data, inicio: `${inicio}:00`, fim: `${fim}:00`, professor: Number(professor) || 0, sala: Number(sala) || 0, turma: Number(turma) || 0, ignorar: Number(ignorar) || 0 };
	const [reposicoes, aulas] = await Promise.all([
		consultar(`SELECT r.ID_REPOSICAO codigo, IFNULL(c.NOME, '') aluno, TIME_FORMAT(r.HORA_INICIO, '%H:%i') inicio, TIME_FORMAT(r.HORA_FIM, '%H:%i') fim,
			r.LIG_ID_PROFESSOR = :professor mesmo_professor, r.LIG_ID_SALA = :sala mesma_sala
			FROM ${PED()}.pauta_aula_reposicao r
			JOIN ${PED()}.pauta_aula pa ON pa.ID_CONTROLE = r.LIG_ID_PAUTA_AULA
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
			WHERE r.DATA_REPOSICAO = :data AND r.ID_REPOSICAO <> :ignorar AND (r.LIG_ID_PROFESSOR = :professor OR r.LIG_ID_SALA = :sala)
			  AND (:turma = 0 OR IFNULL(r.LIG_ID_TURMA, 0) <> :turma)
			  AND r.HORA_INICIO < :fim AND r.HORA_FIM > :inicio ORDER BY r.HORA_INICIO`, rep),
		consultar(`SELECT p.ID_PAUTA codigo, IFNULL(t.DESCRICAO, '') turma, TIME_FORMAT(p.AULA_HORA, '%H:%i') inicio,
			TIME_FORMAT(ADDTIME(p.AULA_HORA, IFNULL(p.AULA_TEMPO, '00:00:00')), '%H:%i') fim,
			p.LIG_ID_PROFESSOR = :professor mesmo_professor, IFNULL(h.LIG_ID_SALA, 0) = :sala mesma_sala
			FROM ${PED()}.pauta p
			JOIN ${PED()}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA
			LEFT JOIN ${PED()}.turma_horario h ON h.ID_CONTROLE = (SELECT MIN(h2.ID_CONTROLE) FROM ${PED()}.turma_horario h2
				WHERE h2.LIG_ID_TURMA = p.LIG_ID_TURMA AND h2.HORA_INICIAL = p.AULA_HORA AND UPPER(h2.DIA_SEMANA) = UPPER(ELT(DAYOFWEEK(p.AULA_DATA), ${prePauta.DIAS.map((d) => `'${d}'`).join(', ')})))
			WHERE p.AULA_DATA = :data AND p.LIG_ID_TURMA <> :turma AND p.AULA_HORA IS NOT NULL
			  AND (p.LIG_ID_PROFESSOR = :professor OR IFNULL(h.LIG_ID_SALA, 0) = :sala)
			  AND p.AULA_HORA < :fim AND ADDTIME(p.AULA_HORA, IFNULL(p.AULA_TEMPO, '00:00:00')) > :inicio ORDER BY p.AULA_HORA`, rep),
	]);
	const quem = (x) => [Number(x.mesmo_professor) === 1 && rep.professor ? 'o professor' : '', Number(x.mesma_sala) === 1 && rep.sala ? 'a sala' : ''].filter(Boolean).join(' e ');
	return [
		...aulas.filter((x) => quem(x)).map((x) => `${primeira(quem(x))} já ${quem(x).includes(' e ') ? 'têm' : 'tem'} aula da turma ${x.turma} das ${x.inicio} às ${x.fim}`),
		...reposicoes.filter((x) => quem(x)).map((x) => `${primeira(quem(x))} já ${quem(x).includes(' e ') ? 'têm' : 'tem'} a reposição de ${x.aluno} das ${x.inicio} às ${x.fim}`),
	];
}
const primeira = (t) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * Confere os dados da reposição (agendar e alterar): { tipo: OUTRA_TURMA|DIA_ESPECIAL, turma, data, hora_inicio, hora_fim,
 * professor, sala, justificativa }. Em outra turma: mesmo curso, outra turma, com o status dos parâmetros (01/02), que
 * ainda não deu a aula perdida e tem aula no dia da semana (professor, sala e horário vêm do horário dela quando não
 * informados). Devolve { dados, avisos } ou lança 422 com a lista dos problemas.
 */
async function validarReposicao(req, aula, b = {}, { ignorar = 0 } = {}) {
	const problemas = [];
	const tipo = String(b.tipo || '').toUpperCase();
	if (!TIPOS_REPOSICAO[tipo]) problemas.push('Escolha onde repor a aula: em outra turma ou em um dia especial');
	const dataRep = String(b.data || '').slice(0, 10);
	if (!dataValida(dataRep)) problemas.push('Informe a data da reposição');
	else if (dataRep < String(aula.data || '').slice(0, 10)) problemas.push(`A reposição não pode ser antes da aula perdida (${dataBr(aula.data)})`);
	let turma = null;
	let professor = parseInt(b.professor, 10) || 0;
	let sala = parseInt(b.sala, 10) || 0;
	let inicio = String(b.hora_inicio || '').slice(0, 5);
	let fim = String(b.hora_fim || '').slice(0, 5);
	if (tipo === 'OUTRA_TURMA') {
		turma = parseInt(b.turma, 10) || 0;
		const empresaTurma = cadastros.DEFINICOES.turmas.EMPRESA(PED(), 't');
		const [td] = turma ? await consultar(`SELECT t.ID_TURMA id, t.LIG_ID_CURSO curso, t.DESCRICAO nome, t.LIG_ID_STATUS status, IFNULL(TRIM(st.DESCRICAO), '') nome_status,
			${empresaTurma} empresa, ${JA_DADA('t.ID_TURMA')} ja_dada
			FROM ${PED()}.turma t LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = t.LIG_ID_STATUS
			WHERE t.ID_TURMA = :turma ${await filiais.condicao(req, empresaTurma)}`, { turma, pauta: aula.codigo }) : [];
		if (!turma) problemas.push('Escolha a turma da reposição');
		else if (!td) problemas.push(`A turma ${turma} não existe ou é de uma empresa não liberada para você`);
		else if (Number(td.id) === aula.turma) problemas.push('A reposição em outra turma não pode ser na própria turma da aula');
		else if (Number(td.curso) !== aula.curso) problemas.push(`A turma ${td.nome} é de outro curso`);
		else {
			const recebem = await statusQueRecebem(Number(td.empresa) || aula.empresa);
			if (recebem.codigos.length && !recebem.codigos.includes(Number(td.status))) {
				problemas.push(`A turma ${td.nome} está com o status ${td.nome_status || td.status}: só recebem reposição as turmas com status ${recebem.nomes}`);
			}
			if (td.ja_dada) problemas.push(`A turma ${td.nome} já teve esta aula em ${dataBr(td.ja_dada)}: escolha uma turma que ainda não a teve`);
		}
		// Professor, sala e horário vêm do horário da turma no dia da semana (quando não informados)
		if (td && dataValida(dataRep)) {
			const [h] = await consultar(`SELECT h.LIG_ID_PROFESSOR professor, h.LIG_ID_SALA sala, TIME_FORMAT(h.HORA_INICIAL, '%H:%i') inicio, TIME_FORMAT(h.HORA_FINAL, '%H:%i') fim
				FROM ${PED()}.turma_horario h WHERE h.LIG_ID_TURMA = :turma AND UPPER(h.DIA_SEMANA) = :dia ORDER BY h.HORA_INICIAL LIMIT 1`,
			{ turma, dia: prePauta.DIAS[new Date(`${dataRep}T12:00:00Z`).getUTCDay()] });
			if (!h) problemas.push(`A turma ${td.nome} não tem aula nesse dia da semana`);
			else {
				professor = professor || Number(h.professor);
				sala = sala || Number(h.sala);
				inicio = horaValida(inicio) ? inicio : h.inicio;
				fim = horaValida(fim) ? fim : h.fim;
			}
		}
	}
	if (!horaValida(inicio) || !horaValida(fim)) problemas.push('Informe o início e o fim da reposição (horas:minutos)');
	else if (prePauta.minutos(fim) <= prePauta.minutos(inicio)) problemas.push('O fim da reposição deve ser depois do início');
	if (!professor) problemas.push('Escolha o professor da reposição');
	else if (!(await consultar(`SELECT CODIGO FROM ${PUB()}.cad_vend WHERE CODIGO = :p`, { p: professor })).length) problemas.push(`O professor ${professor} não existe`);
	if (!sala) problemas.push('Escolha a sala da reposição');
	else {
		const [s] = await consultar(`SELECT ID_SALA, LIG_ID_EMPRESA empresa FROM ${PED()}.sala WHERE ID_SALA = :s`, { s: sala });
		if (!s) problemas.push(`A sala ${sala} não existe`);
		else if (!(await filiais.liberada(req, Number(s.empresa)))) problemas.push('A sala é de uma empresa não liberada para você');
	}
	const justificativa = String(b.justificativa || '').trim().slice(0, 5000);
	if (problemas.length) throw new ErroPauta(422, problemas.join('; '), { erros: problemas });
	const avisos = await conflitosReposicao({ data: dataRep, inicio, fim, professor, sala, turma: turma || 0, ignorar }).catch(() => []);
	return { dados: { tipo, turma: turma || null, professor, sala, inicio, fim, data: dataRep, justificativa }, avisos };
}

/**
 * POST /pauta/:id/chamada/:controle/reposicao — { tipo: OUTRA_TURMA|DIA_ESPECIAL, turma, data, hora_inicio, hora_fim,
 * professor, sala, justificativa } (1059.06 na rota).
 */
async function agendarReposicao(req, res) {
	try {
		const aula = await aulaDa(req, codigoDe(req.params.id));
		if (!aula) throw naoEncontrada();
		const linha = await linhaDa(aula, parseInt(req.params.controle, 10) || 0);
		if (!linha) throw new ErroPauta(404, 'Aluno não encontrado na chamada desta aula.');
		if (aula.situacao !== 'LANCADA') throw new ErroPauta(422, 'A chamada desta aula ainda não foi lançada.');
		if (linha.presenca === 'True') throw new ErroPauta(422, 'O aluno está presente nesta aula: só falta tem reposição.');
		if (linha.justificada === 'True') throw new ErroPauta(422, 'Esta falta está justificada: retire a justificativa para agendar a reposição.');
		if (linha.reposicao) throw new ErroPauta(409, 'Esta falta já tem reposição agendada. Exclua a reposição para agendar outra.');
		const { dados, avisos } = await validarReposicao(req, aula, req.body || {});
		const id = await principal.transaction(async (t) => {
			const executar = chamada.executarCom(principal, t);
			const [novo] = await principal.query(`INSERT INTO ${PED()}.pauta_aula_reposicao (LIG_ID_PAUTA_AULA, LIG_ID_TURMA, LIG_ID_PROFESSOR, LIG_ID_SALA, TIPO_REPOSICAO,
				HORA_INICIO, HORA_FIM, JUSTIFICATIVA, DATA_REPOSICAO, DATA_CADASTRO)
				VALUES (:linha, :turma, :professor, :sala, :tipo, :inicio, :fim, :justificativa, :data, CURDATE())`,
			{ replacements: { linha: linha.id, turma: dados.turma, professor: dados.professor, sala: dados.sala, tipo: TIPOS_REPOSICAO[dados.tipo], inicio: `${dados.inicio}:00`, fim: `${dados.fim}:00`, justificativa: dados.justificativa, data: dados.data }, type: QueryTypes.INSERT, transaction: t });
			await executar(`UPDATE ${PED()}.pauta_aula SET REPOSICAO = 'True' WHERE ID_CONTROLE = :id`, { id: linha.id });
			await observacaoAutomatica(executar, { aluno: linha.aluno, usuario: req.userId, mensagem: `Agendou a reposição da aula do dia ${dataBr(aula.data)} (${aula.nome_disciplina}, turma ${aula.nome_turma}) para ${dataBr(dados.data)} às ${dados.inicio}.` });
			return novo;
		});
		await auditoria.registrar(req, {
			...LOG, registroId: aula.codigo, acao: 'A', antes: { reposicao: '' }, depois: { reposicao: `${linha.nome}: ${ROTULO_TIPO[dados.tipo]}, ${dataBr(dados.data)} ${dados.inicio}–${dados.fim}` },
			descricao: `Agendou reposição para ${linha.nome} (contrato ${linha.contrato}) da aula de ${dataBr(aula.data)}`,
		});
		await logReposicao(req, { id, acao: 'I', depois: await reposicaoParaLog(id), descricao: `Reposição de ${linha.nome} (contrato ${linha.contrato}) da aula de ${dataBr(aula.data)}` });
		res.json({ message: 'Reposição agendada.', reposicao: id, avisos });
	} catch (erro) {
		falha(res, erro, 'Erro ao agendar a reposição. Nada foi gravado');
	}
}

/**
 * Exclui a reposição da falta (linha da chamada) dentro da transação: desmarca a chamada, registra no histórico do
 * aluno e refaz faltas e status do contrato. Devolve { mudanca, antes } para o log (gravado pelo chamador depois do commit).
 */
async function excluirReposicaoNa(t, req, aula, linha) {
	const executar = chamada.executarCom(principal, t);
	const [rep] = await consultar(`SELECT DATE_FORMAT(DATA_REPOSICAO, '%Y-%m-%d') data, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d') cadastro FROM ${PED()}.pauta_aula_reposicao WHERE ID_REPOSICAO = :id`, { id: linha.reposicao }, t);
	const antes = await reposicaoParaLog(linha.reposicao, t);
	await executar(`DELETE FROM ${PED()}.pauta_aula_reposicao WHERE LIG_ID_PAUTA_AULA = :id`, { id: linha.id });
	await executar(`UPDATE ${PED()}.pauta_aula SET REPOSICAO = 'False' WHERE ID_CONTROLE = :id`, { id: linha.id });
	await observacaoAutomatica(executar, { aluno: linha.aluno, usuario: req.userId, mensagem: `Removeu a reposição da aula do dia ${dataBr(aula.data)}, marcada para ${dataBr(rep && rep.data)} e cadastrada em ${dataBr(rep && rep.cadastro)}.` });
	const mudanca = await recalcularUm(aula, Number(linha.contrato), req, t);
	return { mudanca, antes, data: rep && rep.data };
}

/** Logs da exclusão (pauta e reposição), depois do commit. */
async function logExclusao(req, aula, linha, { antes, data }) {
	await auditoria.registrar(req, { ...LOG, registroId: aula.codigo, acao: 'A', antes: { reposicao: `${linha.nome}: ${dataBr(data)}` }, depois: { reposicao: '' }, descricao: `Excluiu a reposição de ${linha.nome} (contrato ${linha.contrato})` });
	await logReposicao(req, { id: linha.reposicao, acao: 'E', antes, descricao: `Reposição de ${linha.nome} (contrato ${linha.contrato}) da aula de ${dataBr(aula.data)}` });
}

/** DELETE /pauta/:id/chamada/:controle/reposicao (1059.06 na rota). */
async function excluirReposicao(req, res) {
	try {
		const aula = await aulaDa(req, codigoDe(req.params.id));
		if (!aula) throw naoEncontrada();
		const linha = await linhaDa(aula, parseInt(req.params.controle, 10) || 0);
		if (!linha) throw new ErroPauta(404, 'Aluno não encontrado na chamada desta aula.');
		if (!linha.reposicao) throw new ErroPauta(404, 'Esta falta não tem reposição agendada.');
		const r = await principal.transaction((t) => excluirReposicaoNa(t, req, aula, linha));
		await logExclusao(req, aula, linha, r);
		res.json({ message: 'Reposição excluída.', mudanca_status: r.mudanca });
	} catch (erro) {
		falha(res, erro, 'Erro ao excluir a reposição. Nada foi excluído');
	}
}

/** Grava a presença do aluno na reposição { presente: S|N|'' } e refaz o status do contrato; devolve a mudança de status. */
async function gravarPresencaReposicao(req, aula, linha, presente) {
	const v = String(presente || '').toUpperCase();
	const presenca = v === 'S' ? 'True' : v === 'N' ? 'False' : null;
	if (presenca) {
		const [r] = await consultar(`SELECT DATE_FORMAT(DATA_REPOSICAO, '%Y-%m-%d') data FROM ${PED()}.pauta_aula_reposicao WHERE ID_REPOSICAO = :id`, { id: linha.reposicao });
		if (r && r.data > hoje()) throw new ErroPauta(422, `A reposição é em ${dataBr(r.data)}: a presença só pode ser registrada a partir do dia da reposição.`);
	}
	const antes = await reposicaoParaLog(linha.reposicao);
	const mudanca = await principal.transaction(async (t) => {
		await chamada.executarCom(principal, t)(`UPDATE ${PED()}.pauta_aula_reposicao SET PRESENCA = :presenca, DATA_ALTERACAO = CURDATE() WHERE ID_REPOSICAO = :id`, { id: linha.reposicao, presenca });
		return recalcularUm(aula, Number(linha.contrato), req, t);
	});
	const rotulo = ROTULO_PRESENCA[String(presenca)];
	await auditoria.registrar(req, { ...LOG, registroId: aula.codigo, acao: 'A', depois: { presenca_reposicao: `${linha.nome}: ${rotulo}` }, descricao: `Presença de ${linha.nome} na reposição: ${rotulo}` });
	await logReposicao(req, { id: linha.reposicao, acao: 'A', antes: { presenca: antes.presenca }, depois: { presenca: rotulo }, descricao: `Presença de ${linha.nome} na reposição: ${rotulo}` });
	return mudanca;
}

/** PUT /pauta/:id/chamada/:controle/reposicao { presente: S|N|'' } — presença do aluno na reposição (1059.06). */
async function presencaReposicao(req, res) {
	try {
		const aula = await aulaDa(req, codigoDe(req.params.id));
		if (!aula) throw naoEncontrada();
		const linha = await linhaDa(aula, parseInt(req.params.controle, 10) || 0);
		if (!linha) throw new ErroPauta(404, 'Aluno não encontrado na chamada desta aula.');
		if (!linha.reposicao) throw new ErroPauta(404, 'Esta falta não tem reposição agendada.');
		const mudanca = await gravarPresencaReposicao(req, aula, linha, req.body && req.body.presente);
		res.json({ message: 'Presença na reposição gravada.', mudanca_status: mudanca });
	} catch (erro) {
		falha(res, erro, 'Erro ao gravar a presença na reposição');
	}
}

/**
 * Onde repor a aula: turmas do mesmo curso (empresas liberadas, não encerradas), com a próxima aula prevista da mesma
 * disciplina, os dias de aula e, quando não pode receber, o motivo (`bloqueio`: status fora dos parâmetros 01/02 ou a
 * aula perdida já dada); e as salas das empresas liberadas (as da empresa da aula primeiro).
 */
async function opcoesReposicao(req, aula) {
	const empresaTurma = cadastros.DEFINICOES.turmas.EMPRESA(PED(), 't');
	const [lista, salas] = await Promise.all([
		consultar(`SELECT t.ID_TURMA valor, t.DESCRICAO texto, t.LIG_ID_STATUS status, IFNULL(TRIM(st.DESCRICAO), '') nome_status, ${empresaTurma} empresa,
			(SELECT DATE_FORMAT(MIN(px.AULA_DATA), '%Y-%m-%d') FROM ${PED()}.pauta px WHERE px.LIG_ID_TURMA = t.ID_TURMA AND px.LIG_ID_DISCIPLINA = :disciplina
				AND px.SITUACAO_PAUTA <> 'True' AND px.AULA_DATA >= GREATEST(CURDATE(), :data)) proxima_aula,
			(SELECT GROUP_CONCAT(DISTINCT h.DIA_SEMANA ORDER BY FIELD(UPPER(h.DIA_SEMANA), ${prePauta.DIAS.map((d) => `'${d}'`).join(', ')}) SEPARATOR ', ') FROM ${PED()}.turma_horario h WHERE h.LIG_ID_TURMA = t.ID_TURMA) dias,
			${JA_DADA('t.ID_TURMA')} ja_dada
			FROM ${PED()}.turma t LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = t.LIG_ID_STATUS
			WHERE t.LIG_ID_CURSO = :curso AND t.ID_TURMA <> :turma
			  AND (t.DATA_TERMINO IS NULL OR t.DATA_TERMINO = '0000-00-00' OR t.DATA_TERMINO >= CURDATE()) ${await filiais.condicao(req, empresaTurma)}
			ORDER BY proxima_aula IS NULL, proxima_aula, t.DESCRICAO`, { curso: aula.curso, turma: aula.turma, disciplina: aula.disciplina, pauta: aula.codigo, data: String(aula.data || '').slice(0, 10) }),
		consultar(`SELECT s.ID_SALA valor, s.DESCRICAO texto, s.LIG_ID_EMPRESA empresa FROM ${PED()}.sala s
			WHERE IFNULL(s.SITUACAO, 'True') <> 'False' ${await filiais.condicao(req, 's.LIG_ID_EMPRESA')} ORDER BY s.LIG_ID_EMPRESA = :empresa DESC, s.DESCRICAO`, { empresa: aula.empresa || 0 }).catch(() => []),
	]);
	const recebem = {};
	const turmasLista = [];
	for (const t of lista) {
		const empresa = Number(t.empresa) || aula.empresa;
		if (!recebem[empresa]) recebem[empresa] = await statusQueRecebem(empresa);
		const r = recebem[empresa];
		let bloqueio = '';
		if (r.codigos.length && !r.codigos.includes(Number(t.status))) bloqueio = `status ${t.nome_status || t.status} (recebem: ${r.nomes})`;
		else if (t.ja_dada) bloqueio = `já teve esta aula em ${dataBr(t.ja_dada)}`;
		turmasLista.push({ valor: t.valor, texto: t.texto, proxima_aula: t.proxima_aula, dias: t.dias, nome_status: t.nome_status, bloqueio });
	}
	return { turmas: turmasLista, salas };
}

/** GET /pauta/:id/turmas_reposicao — opções para agendar a reposição (opcoesReposicao). */
async function turmasReposicao(req, res) {
	try {
		const aula = await aulaDa(req, codigoDe(req.params.id));
		if (!aula) throw naoEncontrada();
		res.json(await opcoesReposicao(req, aula));
	} catch (erro) {
		falha(res, erro, 'Erro ao listar as turmas para reposição');
	}
}

/** GET /pauta/reposicao/:reposicao — dados da guia de reposição (empresa, aluno, aula perdida e a reposição). */
async function guiaReposicao(req, res) {
	try {
		const id = parseInt(req.params.reposicao, 10) || 0;
		const [r] = await consultar(`SELECT r.ID_REPOSICAO codigo, IF(r.TIPO_REPOSICAO = 1, 'OUTRA_TURMA', 'DIA_ESPECIAL') tipo,
			DATE_FORMAT(r.DATA_REPOSICAO, '%Y-%m-%d') data, TIME_FORMAT(r.HORA_INICIO, '%H:%i') inicio, TIME_FORMAT(r.HORA_FIM, '%H:%i') fim,
			IFNULL(r.JUSTIFICATIVA, '') justificativa, IFNULL(tr.DESCRICAO, '') turma_reposicao, IFNULL(s.DESCRICAO, '') sala, IFNULL(v.NOME, '') professor,
			pa.LIG_ID_CONTRATO contrato, IFNULL(c.NOME, '') aluno, p.ID_PAUTA pauta, DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data_aula, IFNULL(t.DESCRICAO, '') turma,
			IFNULL(d.DESCRICAO, '') disciplina, IFNULL(tc.DESCRICAO, '') curso, ${def.EMPRESA()} empresa,
			(SELECT GROUP_CONCAT(ac.DESCRICAO ORDER BY ac.PRIORIDADE SEPARATOR '; ') FROM ${PED()}.pauta_conteudo pc JOIN ${PED()}.aula_conteudo ac ON ac.ID_CONTEUDO = pc.LIG_ID_CONTEUDO WHERE pc.LIG_ID_PAUTA = p.ID_PAUTA) conteudos
			FROM ${PED()}.pauta_aula_reposicao r
			JOIN ${PED()}.pauta_aula pa ON pa.ID_CONTROLE = r.LIG_ID_PAUTA_AULA
			JOIN ${PED()}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA
			JOIN ${PED()}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA
			LEFT JOIN ${PED()}.curso tc ON tc.ID_CURSO = t.LIG_ID_CURSO
			LEFT JOIN ${PED()}.disciplina d ON d.ID_DISCIPLINA = p.LIG_ID_DISCIPLINA
			LEFT JOIN ${PED()}.turma tr ON tr.ID_TURMA = r.LIG_ID_TURMA
			LEFT JOIN ${PED()}.sala s ON s.ID_SALA = r.LIG_ID_SALA
			LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = r.LIG_ID_PROFESSOR
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
			WHERE r.ID_REPOSICAO = :id ${await filiais.condicao(req, def.EMPRESA())}`, { id });
		if (!r) throw new ErroPauta(404, 'Reposição não encontrada.');
		res.json({ ...r, justificativa: chamada.rtfParaTexto(r.justificativa) });
	} catch (erro) {
		falha(res, erro, 'Erro ao consultar a reposição');
	}
}

/** GET /pauta/contrato/:contrato/status — histórico de status do contrato (cad_orca_status). */
async function historicoStatus(req, res) {
	try {
		const contrato = parseInt(req.params.contrato, 10) || 0;
		const lista = await consultar(`SELECT DATE_FORMAT(h.DATA_CADASTRO, '%Y-%m-%d') data, TIME_FORMAT(h.HORA_CADASTRO, '%H:%i') hora,
			COALESCE(NULLIF(TRIM(u.APELIDO), ''), TRIM(u.NOME), '') usuario, IFNULL(TRIM(st.DESCRICAO), '') status, IFNULL(st.COR, 0) cor
			FROM ${PRI()}.cad_orca_status h LEFT JOIN ${PUB()}.cad_vend u ON u.CODIGO = h.LIG_ID_USUARIO LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = h.LIG_ID_STATUS
			WHERE h.LIG_ID_MOVIMENTACAO = :contrato ORDER BY h.DATA_CADASTRO DESC, h.HORA_CADASTRO DESC, h.ID_REGISTRO DESC LIMIT 200`, { contrato });
		res.json(lista);
	} catch (erro) {
		falha(res, erro, 'Erro ao consultar o histórico de status do contrato');
	}
}

/** POST /pauta/aluno/:cliente/observacoes { mensagem } (001.19) e DELETE /pauta/aluno/:cliente/observacoes/:obs (001.20). */
async function incluirObservacao(req, res) {
	try {
		const cliente = parseInt(req.params.cliente, 10) || 0;
		const mensagem = String((req.body && req.body.mensagem) || '').trim();
		if (!mensagem) throw new ErroPauta(422, 'Escreva a observação.');
		if (mensagem.length > 5000) throw new ErroPauta(422, 'A observação deve ter até 5.000 caracteres.');
		const [c] = await consultar(`SELECT CODIGO FROM ${PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente });
		if (!c) throw new ErroPauta(404, 'Aluno (cliente) não encontrado.');
		const [id] = await principal.query(`INSERT INTO ${PUB()}.cad_clie_auditoria (LIG_ID_CLIENTE, LIG_ID_USUARIO, REGISTRO, STATUS, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
			VALUES (:cliente, :usuario, 'False', 'PEDAGÓGICO', :mensagem, CURDATE(), CURTIME())`, { replacements: { cliente, usuario: Number(req.userId) || 0, mensagem }, type: QueryTypes.INSERT });
		res.json({ message: 'Observação registrada.', codigo: id });
	} catch (erro) {
		falha(res, erro, 'Erro ao registrar a observação');
	}
}
async function excluirObservacao(req, res) {
	try {
		const cliente = parseInt(req.params.cliente, 10) || 0;
		const obs = parseInt(req.params.obs, 10) || 0;
		const [o] = await consultar(`SELECT ID_AUDITORIA, REGISTRO FROM ${PUB()}.cad_clie_auditoria WHERE ID_AUDITORIA = :obs AND LIG_ID_CLIENTE = :cliente`, { obs, cliente });
		if (!o) throw new ErroPauta(404, 'Observação não encontrada.');
		if (o.REGISTRO === 'True') throw new ErroPauta(422, 'Observação gravada automaticamente pelo sistema não pode ser excluída.');
		await principal.query(`DELETE FROM ${PUB()}.cad_clie_auditoria WHERE ID_AUDITORIA = :obs`, { replacements: { obs } });
		res.json({ message: 'Observação excluída.' });
	} catch (erro) {
		falha(res, erro, 'Erro ao excluir a observação');
	}
}

/** Filtros comuns dos relatórios: empresa, curso, turma, disciplina, data_de, data_ate (empresas liberadas). */
async function filtrosRelatorio(req) {
	const q = req.query || {};
	const where = [await filiais.condicao(req, def.EMPRESA()) || ''];
	const repl = {};
	const num = (k, sql) => { const v = parseInt(q[k], 10); if (v > 0) { where.push(`AND ${sql} = :${k}`); repl[k] = v; } };
	num('empresa', def.EMPRESA());
	num('curso', 't.LIG_ID_CURSO');
	num('turma', 'p.LIG_ID_TURMA');
	num('disciplina', 'p.LIG_ID_DISCIPLINA');
	num('professor', 'p.LIG_ID_PROFESSOR');
	if (q.data_de && !dataValida(q.data_de)) throw new ErroPauta(422, 'Data inicial inválida.');
	if (q.data_ate && !dataValida(q.data_ate)) throw new ErroPauta(422, 'Data final inválida.');
	if (q.data_de) { where.push('AND p.AULA_DATA >= :data_de'); repl.data_de = q.data_de; }
	if (q.data_ate) { where.push('AND p.AULA_DATA <= :data_ate'); repl.data_ate = q.data_ate; }
	return { where: where.join(' '), repl };
}

/**
 * GET /pauta/relatorio/evasao — evolução de alunos frequentes por turma (aulas lançadas): por aula, frequentes e a
 * diferença para a aula anterior; e os alunos em evasão (faltas seguidas no limite do parâmetro) na última chamada de
 * cada turma. 1059.03 na rota.
 */
async function relatorioEvasao(req, res) {
	try {
		await def.preparar(ctx());
		const { where, repl } = await filtrosRelatorio(req);
		const aulas = await consultar(`SELECT p.ID_PAUTA codigo, p.LIG_ID_TURMA turma, IFNULL(t.DESCRICAO, '') nome_turma, IFNULL(tc.DESCRICAO, '') nome_curso,
			IFNULL(d.DESCRICAO, '') nome_disciplina, IFNULL(v.NOME, '') nome_professor, DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data,
			IFNULL(p.FREQUENTE, 0) frequente, IFNULL(p.EVASAO, 0) evasao,
			(SELECT COUNT(*) FROM ${PED()}.pauta_aula x WHERE x.LIG_ID_PAUTA = p.ID_PAUTA AND x.PRESENCA = 'True') presentes,
			(SELECT COUNT(*) FROM ${PED()}.pauta_aula x WHERE x.LIG_ID_PAUTA = p.ID_PAUTA) alunos
			FROM ${PED()}.pauta p ${def.joins(ctx())}
			WHERE p.SITUACAO_PAUTA = 'True' ${where}
			ORDER BY t.DESCRICAO, p.LIG_ID_TURMA, p.AULA_DATA, p.AULA_HORA, p.ID_PAUTA LIMIT 20000`, repl);
		const turmas = [...new Set(aulas.map((a) => Number(a.turma)))];
		const alunos = turmas.length ? await consultar(`SELECT p.LIG_ID_TURMA turma, pa.LIG_ID_CONTRATO contrato, IFNULL(c.NOME, '') nome, pa.FALTAS_CONSECUTIVAS faltas_consecutivas,
				IFNULL(TRIM(st.DESCRICAO), '') nome_status, DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') ultima_aula
			FROM ${PED()}.pauta_aula pa JOIN ${PED()}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
			LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = pa.LIG_ID_CONTRATO LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = o.STATUS
			WHERE pa.EVASAO = 'S' AND p.LIG_ID_TURMA IN (:turmas)
			  AND p.ID_PAUTA = (SELECT p2.ID_PAUTA FROM ${PED()}.pauta_aula pa2 JOIN ${PED()}.pauta p2 ON p2.ID_PAUTA = pa2.LIG_ID_PAUTA AND p2.SITUACAO_PAUTA = 'True'
				WHERE pa2.LIG_ID_CONTRATO = pa.LIG_ID_CONTRATO AND p2.LIG_ID_TURMA = p.LIG_ID_TURMA ORDER BY p2.AULA_DATA DESC, p2.AULA_HORA DESC, p2.ID_PAUTA DESC LIMIT 1)
			ORDER BY c.NOME`, { turmas }) : [];
		const porTurma = new Map();
		for (const a of aulas) {
			const k = Number(a.turma);
			if (!porTurma.has(k)) porTurma.set(k, { turma: k, nome_turma: a.nome_turma, nome_curso: a.nome_curso, aulas: [], alunos_evasao: [] });
			porTurma.get(k).aulas.push({ ...a, frequente: Number(a.frequente), evasao: Number(a.evasao), presentes: Number(a.presentes), alunos: Number(a.alunos) });
		}
		alunos.forEach((a) => porTurma.get(Number(a.turma)) && porTurma.get(Number(a.turma)).alunos_evasao.push({ ...a, faltas_consecutivas: Number(a.faltas_consecutivas) || 0 }));
		const lista = [...porTurma.values()].map((t) => ({
			...t,
			perda: t.aulas.reduce((s, a) => s + Math.min(0, a.evasao), 0),
			ganho: t.aulas.reduce((s, a) => s + Math.max(0, a.evasao), 0),
			frequentes_inicio: t.aulas.length ? t.aulas[0].frequente - t.aulas[0].evasao : 0,
			frequentes_fim: t.aulas.length ? t.aulas[t.aulas.length - 1].frequente : 0,
		}));
		res.json({ turmas: lista, total_aulas: aulas.length });
	} catch (erro) {
		falha(res, erro, 'Erro ao montar o relatório de evasão');
	}
}

/**
 * GET /pauta/relatorio/pauta/:turma — pauta impressa da turma: alunos × aulas (P presente, F falta, J justificada,
 * R falta com reposição feita), com os conteúdos de cada aula. Filtros disciplina, data_de e data_ate. 1059.03 na rota.
 */
async function relatorioPauta(req, res) {
	try {
		await def.preparar(ctx());
		const turma = parseInt(req.params.turma, 10) || 0;
		req.query = { ...(req.query || {}), turma };
		const { where, repl } = await filtrosRelatorio(req);
		const somenteLancadas = String((req.query || {}).previstas || 'N').toUpperCase() !== 'S';
		const aulas = await consultar(`SELECT p.ID_PAUTA codigo, DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data, TIME_FORMAT(p.AULA_HORA, '%H:%i') hora,
			IFNULL(d.DESCRICAO, '') nome_disciplina, IFNULL(d.SIGLA, '') sigla_disciplina, IFNULL(v.NOME, '') nome_professor,
			IF(p.SITUACAO_PAUTA = 'True', 'LANCADA', 'PREVISTA') situacao, IFNULL(t.DESCRICAO, '') nome_turma, IFNULL(tc.DESCRICAO, '') nome_curso,
			${def.EMPRESA()} empresa, IFNULL(p.OBS, '') diario,
			(SELECT GROUP_CONCAT(ac.DESCRICAO ORDER BY ac.PRIORIDADE SEPARATOR '; ') FROM ${PED()}.pauta_conteudo pc JOIN ${PED()}.aula_conteudo ac ON ac.ID_CONTEUDO = pc.LIG_ID_CONTEUDO WHERE pc.LIG_ID_PAUTA = p.ID_PAUTA) conteudos
			FROM ${PED()}.pauta p ${def.joins(ctx())}
			WHERE 1 = 1 ${somenteLancadas ? "AND p.SITUACAO_PAUTA = 'True'" : ''} ${where}
			ORDER BY p.AULA_DATA, p.AULA_HORA, p.ID_PAUTA LIMIT 400`, repl);
		const [tinfo] = await consultar(`SELECT t.ID_TURMA codigo, t.DESCRICAO nome, IFNULL(tc.DESCRICAO, '') curso, ${cadastros.DEFINICOES.turmas.EMPRESA(PED(), 't')} empresa
			FROM ${PED()}.turma t LEFT JOIN ${PED()}.curso tc ON tc.ID_CURSO = t.LIG_ID_CURSO
			WHERE t.ID_TURMA = :turma ${await filiais.condicao(req, cadastros.DEFINICOES.turmas.EMPRESA(PED(), 't'))}`, { turma });
		if (!tinfo) throw new ErroPauta(404, 'Turma não encontrada.');
		const ids = aulas.map((a) => a.codigo);
		const marcas = ids.length ? await consultar(`SELECT pa.LIG_ID_PAUTA pauta, pa.LIG_ID_CONTRATO contrato, IFNULL(c.NOME, '') nome,
			CASE WHEN pa.PRESENCA = 'True' THEN 'P' WHEN pa.FALTA_JUSTIFICADA = 'True' THEN 'J'
				WHEN EXISTS (SELECT 1 FROM ${PED()}.pauta_aula_reposicao r WHERE r.LIG_ID_PAUTA_AULA = pa.ID_CONTROLE AND r.PRESENCA = 'True') THEN 'R' ELSE 'F' END marca
			FROM ${PED()}.pauta_aula pa LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO WHERE pa.LIG_ID_PAUTA IN (:ids)`, { ids }) : [];
		const alunos = new Map();
		for (const m of marcas) {
			const k = Number(m.contrato);
			if (!alunos.has(k)) alunos.set(k, { contrato: k, nome: m.nome, marcas: {}, presencas: 0, faltas: 0, justificadas: 0, reposicoes: 0 });
			const a = alunos.get(k);
			a.marcas[m.pauta] = m.marca;
			if (m.marca === 'P') a.presencas += 1; else if (m.marca === 'F') a.faltas += 1; else if (m.marca === 'J') a.justificadas += 1; else a.reposicoes += 1;
		}
		// Alunos ativos sem chamada no período também aparecem (linha em branco para a pauta em papel)
		const ativos = await chamada.elegiveis(consultar, ctx(), { turma, disciplina: 0, data: hoje() });
		ativos.forEach((e) => { if (!alunos.has(Number(e.contrato))) alunos.set(Number(e.contrato), { contrato: Number(e.contrato), nome: e.nome, marcas: {}, presencas: 0, faltas: 0, justificadas: 0, reposicoes: 0 }); });
		const lista = [...alunos.values()].map((a) => {
			const contam = a.presencas + a.faltas + a.reposicoes;
			return { ...a, perc_presenca: contam ? Math.round(((a.presencas + a.reposicoes) / contam) * 1000) / 10 : null };
		}).sort((x, y) => String(x.nome).localeCompare(String(y.nome), 'pt-BR'));
		res.json({ turma: tinfo, aulas: aulas.map((a) => ({ ...a, diario: chamada.rtfParaTexto(a.diario) })), alunos: lista });
	} catch (erro) {
		falha(res, erro, 'Erro ao montar a pauta da turma');
	}
}

module.exports = {
	lancamento, gravarChamada, excluirChamada, finalizarDisciplina: disciplina(true), estornarDisciplina: disciplina(false),
	justificar: justificativa(true), retirarJustificativa: justificativa(false), agendarReposicao, excluirReposicao, presencaReposicao,
	turmasReposicao, guiaReposicao, historicoStatus, incluirObservacao, excluirObservacao, relatorioEvasao, relatorioPauta, aulaDa, ErroPauta, falha,
	// Tela Reposições (reposicao_acoes.js)
	linhaDa, validarReposicao, conflitosReposicao, opcoesReposicao, excluirReposicaoNa, logExclusao, gravarPresencaReposicao,
	reposicaoParaLog, logReposicao, observacaoAutomatica, recalcularUm, LOG, ROTULO_TIPO, TIPOS_REPOSICAO,
};
