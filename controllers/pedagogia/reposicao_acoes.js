const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const cadastros = require('./cadastros');
const chamada = require('../../services/pedagogia/chamada');
const pauta = require('./pauta_acoes');

/*
 * Ações da tela Reposições (Pedagogia > Agendamentos > Reposições; desktop u_consultareposicao.pas e
 * u_cadastropautareposicao.pas; decisões de 21/12/2026). A listagem, a prévia e o filtro avançado ficam no motor de
 * cadastros (cadastros/reposicoes.js); aqui o que muda a reposição, com as mesmas regras do agendamento pela pauta
 * (pauta_acoes.js: validarReposicao, conflitos, status do contrato refeito e registro no histórico do aluno):
 *   GET    /reposicao/faltas            faltas sem justificativa e sem reposição, para agendar (1059.06)
 *   GET    /reposicao/conflitos         professor ou sala ocupados no dia e horário (aviso, não bloqueia) (1059.06)
 *   GET    /reposicao/:id/opcoes        turmas e salas para alterar a reposição (1059.06)
 *   PUT    /reposicao/:id               altera a reposição (1059.06); com a presença registrada só a observação muda
 *   PUT    /reposicao/:id/presenca      presença do aluno na reposição (1059.06)
 *   DELETE /reposicao/:ids              exclui as reposições (1059.06), todas ou nenhuma
 * Reposição de empresa não liberada ao usuário responde 404.
 */

const PED = () => bancoEmpresa.banco('pedagogico');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const def = cadastros.DEFINICOES.reposicoes;
const { ErroPauta, falha } = pauta;
const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const dataBr = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('/') : '');

/** Reposição com a aula perdida e a linha da chamada (null = 404, inclusive de empresa não liberada). */
async function reposicaoDa(req, id) {
	const [r] = await consultar(`SELECT r.ID_REPOSICAO id, pa.ID_CONTROLE controle, pa.LIG_ID_PAUTA pauta, r.TIPO_REPOSICAO tipo, r.LIG_ID_TURMA turma,
		r.LIG_ID_PROFESSOR professor, r.LIG_ID_SALA sala, DATE_FORMAT(r.DATA_REPOSICAO, '%Y-%m-%d') data, TIME_FORMAT(r.HORA_INICIO, '%H:%i') inicio,
		TIME_FORMAT(r.HORA_FIM, '%H:%i') fim, r.PRESENCA presenca, IFNULL(r.JUSTIFICATIVA, '') justificativa, IFNULL(v.NOME, '') nome_professor
		FROM ${PED()}.pauta_aula_reposicao r JOIN ${PED()}.pauta_aula pa ON pa.ID_CONTROLE = r.LIG_ID_PAUTA_AULA
		LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = r.LIG_ID_PROFESSOR WHERE r.ID_REPOSICAO = :id`, { id });
	if (!r) return null;
	const aula = await pauta.aulaDa(req, Number(r.pauta));
	if (!aula) return null;
	const linha = await pauta.linhaDa(aula, Number(r.controle));
	if (!linha) return null;
	return { rep: { ...r, tipo: Number(r.tipo) === 1 ? 'OUTRA_TURMA' : 'DIA_ESPECIAL', justificativa: chamada.rtfParaTexto(r.justificativa) }, aula, linha };
}
const naoEncontrada = () => new ErroPauta(404, 'Reposição não encontrada.');

/** GET /reposicao/faltas?texto=&offset=&limit= — faltas das aulas lançadas sem justificativa e sem reposição (mais recentes primeiro). */
async function faltas(req, res) {
	try {
		await def.preparar({ consultar, PED: PED() });
		const texto = String(req.query.texto || '').trim();
		const limite = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
		const inicio = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const empresa = def.EMPRESA();
		const repl = { texto: `%${texto}%`, numero: /^\d+$/.test(texto) ? Number(texto) : -1, limite, inicio };
		const filtro = texto ? `AND (c.NOME LIKE :texto OR t.DESCRICAO LIKE :texto OR d.DESCRICAO LIKE :texto OR pa.LIG_ID_CONTRATO = :numero)` : '';
		const de = `FROM ${PED()}.pauta_aula pa
			JOIN ${PED()}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA AND p.SITUACAO_PAUTA = 'True'
			JOIN ${PED()}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA
			LEFT JOIN ${PED()}.curso tc ON tc.ID_CURSO = t.LIG_ID_CURSO
			LEFT JOIN ${PED()}.disciplina d ON d.ID_DISCIPLINA = p.LIG_ID_DISCIPLINA
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
			WHERE IFNULL(pa.PRESENCA, 'False') <> 'True' AND IFNULL(pa.FALTA_JUSTIFICADA, 'False') <> 'True'
			  AND NOT EXISTS (SELECT 1 FROM ${PED()}.pauta_aula_reposicao r WHERE r.LIG_ID_PAUTA_AULA = pa.ID_CONTROLE)
			  ${await filiais.condicao(req, empresa)} ${filtro}`;
		const [[{ total }], data] = await Promise.all([
			consultar(`SELECT COUNT(*) total ${de}`, repl),
			consultar(`SELECT pa.ID_CONTROLE controle, p.ID_PAUTA pauta, pa.LIG_ID_CONTRATO contrato, pa.LIG_ID_ALUNO aluno, IFNULL(c.NOME, '') nome,
				DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data, TIME_FORMAT(p.AULA_HORA, '%H:%i') hora, t.DESCRICAO turma, IFNULL(tc.DESCRICAO, '') curso,
				IFNULL(d.DESCRICAO, '') disciplina, IFNULL(pa.FALTAS_CONSECUTIVAS, 0) faltas_consecutivas
				${de} ORDER BY p.AULA_DATA DESC, c.NOME LIMIT :inicio, :limite`, repl),
		]);
		res.json({ total: Number(total) || 0, data });
	} catch (erro) {
		falha(res, erro, 'Erro ao listar as faltas para reposição');
	}
}

/** GET /reposicao/conflitos?data=&hora_inicio=&hora_fim=&professor=&sala=&turma=&ignorar= — avisos de agenda. */
async function conflitos(req, res) {
	try {
		const q = req.query || {};
		const avisos = await pauta.conflitosReposicao({
			data: String(q.data || '').slice(0, 10), inicio: String(q.hora_inicio || '').slice(0, 5), fim: String(q.hora_fim || '').slice(0, 5),
			professor: parseInt(q.professor, 10) || 0, sala: parseInt(q.sala, 10) || 0, turma: parseInt(q.turma, 10) || 0, ignorar: codigoDe(q.ignorar),
		});
		res.json({ avisos });
	} catch (erro) {
		falha(res, erro, 'Erro ao conferir a agenda da reposição');
	}
}

/** GET /reposicao/:id/opcoes — a reposição atual, a aula perdida e as turmas e salas onde repor. */
async function opcoes(req, res) {
	try {
		const achada = await reposicaoDa(req, codigoDe(req.params.id));
		if (!achada) throw naoEncontrada();
		const { rep, aula, linha } = achada;
		res.json({
			reposicao: { ...rep, presenca: rep.presenca === 'True' ? 'S' : rep.presenca === 'False' ? 'N' : '' },
			aula: { codigo: aula.codigo, data: aula.data, turma: aula.turma, nome_turma: aula.nome_turma, nome_disciplina: aula.nome_disciplina },
			aluno: { nome: linha.nome, contrato: linha.contrato },
			...(await pauta.opcoesReposicao(req, aula)),
		});
	} catch (erro) {
		falha(res, erro, 'Erro ao carregar a reposição');
	}
}

/**
 * PUT /reposicao/:id — { tipo, turma, data, hora_inicio, hora_fim, professor, sala, justificativa } (as regras do
 * agendamento). Com a presença já registrada, só a observação muda (422 ao mudar o resto: retire a presença antes).
 */
async function alterar(req, res) {
	try {
		const id = codigoDe(req.params.id);
		const achada = await reposicaoDa(req, id);
		if (!achada) throw naoEncontrada();
		const { rep, aula, linha } = achada;
		const b = req.body || {};
		const antes = await pauta.reposicaoParaLog(id);
		let dados;
		let avisos = [];
		if (rep.presenca !== null && rep.presenca !== undefined) {
			const mudou = [
				String(b.tipo || rep.tipo).toUpperCase() !== rep.tipo,
				b.data !== undefined && String(b.data).slice(0, 10) !== rep.data,
				b.hora_inicio !== undefined && String(b.hora_inicio).slice(0, 5) !== rep.inicio,
				b.hora_fim !== undefined && String(b.hora_fim).slice(0, 5) !== rep.fim,
				b.turma !== undefined && (parseInt(b.turma, 10) || 0) !== (Number(rep.turma) || 0),
				b.professor !== undefined && b.professor !== null && (parseInt(b.professor, 10) || 0) !== Number(rep.professor),
				b.sala !== undefined && b.sala !== null && (parseInt(b.sala, 10) || 0) !== Number(rep.sala),
			].some(Boolean);
			if (mudou) throw new ErroPauta(422, 'A presença nesta reposição já foi registrada: só a observação pode mudar. Retire a presença para mudar data, horário, turma, professor ou sala.');
			dados = { ...rep, turma: rep.turma, justificativa: String(b.justificativa || '').trim().slice(0, 5000) };
		} else {
			({ dados, avisos } = await pauta.validarReposicao(req, aula, b, { ignorar: id }));
		}
		await principal.transaction(async (t) => {
			const executar = chamada.executarCom(principal, t);
			await executar(`UPDATE ${PED()}.pauta_aula_reposicao SET LIG_ID_TURMA = :turma, LIG_ID_PROFESSOR = :professor, LIG_ID_SALA = :sala, TIPO_REPOSICAO = :tipo,
				HORA_INICIO = :inicio, HORA_FIM = :fim, JUSTIFICATIVA = :justificativa, DATA_REPOSICAO = :data, DATA_ALTERACAO = CURDATE() WHERE ID_REPOSICAO = :id`, {
				id, turma: dados.turma || null, professor: dados.professor, sala: dados.sala, tipo: pauta.TIPOS_REPOSICAO[dados.tipo],
				inicio: `${dados.inicio}:00`, fim: `${dados.fim}:00`, justificativa: dados.justificativa, data: dados.data,
			});
			if (dados.data !== rep.data || dados.inicio !== rep.inicio) {
				await pauta.observacaoAutomatica(executar, { aluno: linha.aluno, usuario: req.userId, mensagem: `Remarcou a reposição da aula do dia ${dataBr(aula.data)} (${aula.nome_disciplina}) de ${dataBr(rep.data)} às ${rep.inicio} para ${dataBr(dados.data)} às ${dados.inicio}.` });
			}
		});
		const depois = await pauta.reposicaoParaLog(id);
		await pauta.logReposicao(req, { id, acao: 'A', antes, depois, descricao: `Reposição de ${linha.nome} (contrato ${linha.contrato}) da aula de ${dataBr(aula.data)}` });
		await auditoria.registrar(req, {
			...pauta.LOG, registroId: aula.codigo, acao: 'A', antes: { reposicao: `${linha.nome}: ${antes.data} ${antes.horario}` }, depois: { reposicao: `${linha.nome}: ${depois.data} ${depois.horario}` },
			descricao: `Alterou a reposição de ${linha.nome} (contrato ${linha.contrato})`,
		});
		res.json({ message: 'Reposição alterada.', avisos });
	} catch (erro) {
		falha(res, erro, 'Erro ao alterar a reposição. Nada foi gravado');
	}
}

/** PUT /reposicao/:id/presenca { presente: S|N|'' } — refaz faltas e status do contrato. */
async function presenca(req, res) {
	try {
		const achada = await reposicaoDa(req, codigoDe(req.params.id));
		if (!achada) throw naoEncontrada();
		const mudanca = await pauta.gravarPresencaReposicao(req, achada.aula, achada.linha, req.body && req.body.presente);
		res.json({ message: 'Presença na reposição gravada.', mudanca_status: mudanca });
	} catch (erro) {
		falha(res, erro, 'Erro ao gravar a presença na reposição');
	}
}

/** DELETE /reposicao/:ids (códigos separados por vírgula) — exclui todas numa transação só, ou nenhuma. */
async function excluir(req, res) {
	try {
		const ids = [...new Set(String(req.params.id || '').split(',').map(codigoDe).filter(Boolean))];
		if (!ids.length) throw new ErroPauta(422, 'Escolha as reposições a excluir.');
		const achadas = [];
		for (const id of ids) {
			const achada = await reposicaoDa(req, id);
			if (!achada) throw new ErroPauta(404, `Reposição ${id} não encontrada: nenhuma foi excluída.`);
			achadas.push(achada);
		}
		const resultados = await principal.transaction(async (t) => {
			const lista = [];
			for (const { aula, linha } of achadas) lista.push(await pauta.excluirReposicaoNa(t, req, aula, linha));
			return lista;
		});
		for (let i = 0; i < achadas.length; i += 1) await pauta.logExclusao(req, achadas[i].aula, achadas[i].linha, resultados[i]);
		const mudancas = resultados.map((r) => r.mudanca).filter(Boolean);
		res.json({ message: ids.length === 1 ? 'Reposição excluída.' : `${ids.length} reposições excluídas.`, mudancas_status: mudancas });
	} catch (erro) {
		falha(res, erro, 'Erro ao excluir as reposições. Nenhuma foi excluída');
	}
}

module.exports = { faltas, conflitos, opcoes, alterar, presenca, excluir };
