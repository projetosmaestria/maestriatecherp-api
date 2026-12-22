const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { mensagem } = require('../../middlewares/permissao_pedagogia');
const cadastros = require('./cadastros');

/*
 * Pedagogia > Atividade extra classe: o que não é cadastro simples (desktop u_dm_extra_classe.pas,
 * u_cadastroextraclassechamada.pas e u_consultaextraclasse.pas), com as decisões de 22/12/2026:
 *   - gravar a atividade: sala ocupada por outra atividade, reposição de aula ou horário de turma pede confirmação
 *     (409 precisa_confirmar), sem bloquear;
 *   - gravar a matrícula: atividade lotada (matrículas ativas >= capacidade; 0 = sem limite) só com a 463.08, e pede
 *     confirmação; sem ela, 403 com o caminho;
 *   - chamada de uma data de aula, das matrículas ativas (e das que já estavam nela), numa transação; a chamada feita
 *     pode ser corrigida, com o antes e o depois no histórico da atividade. A chamada é por data, como no desktop: duas
 *     aulas no mesmo dia têm uma chamada só;
 *   - dados da pauta em branco e dos certificados (carga horária somada de todas as aulas, sem corte).
 */

const LIMITE_CERTIFICADOS = 10;
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });
const PED = () => bancoEmpresa.banco('pedagogico');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const ctx = () => ({ consultar, PED: PED(), PRI: PRI(), PUB: PUB() });
const defAtividade = () => cadastros.DEFINICOES.extra_classes;
const defMatricula = () => cadastros.DEFINICOES.extra_matriculas;
const codigoDe = (id) => Number(helper.verificarDecodificarPk(id)) || 0;

function falha(res, erro, texto) {
	const codigo = erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
	if (['ER_BAD_DB_ERROR', 'ER_NO_SUCH_TABLE'].includes(codigo)) return res.status(503).json({ message: cadastros.SEM_BANCO });
	console.error(`${texto}:`, erro);
	return res.status(500).json({ message: `${texto}.` });
}

/** A atividade visível ao usuário, com as aulas (null se não existe ou não é de empresa liberada). */
async function lerAtividade(req, codigo) {
	const def = defAtividade();
	const [r] = await consultar(`SELECT ${def.select(ctx())} FROM ${PED()}.${def.tabela} ${def.alias} ${def.joins(ctx())}
		WHERE ${def.alias}.${def.pk} = :codigo ${await def.restricao(req)}`, { codigo });
	if (!r) return null;
	await def.detalhar(r, ctx());
	return r;
}

// ---------------------------------------------------------------- gravação com confirmação

/** Salas ocupadas nos horários das aulas: outra atividade ativa, reposição de aula ou turma em andamento na data. */
async function conflitos(aulas, atividade = 0) {
	const def = defAtividade();
	const avisos = [];
	for (const a of Array.isArray(aulas) ? aulas : []) {
		const dia = String((a && a.data) || '').slice(0, 10);
		const sala = parseInt(a && a.sala, 10) || 0;
		if (!sala || !def.dataValida(dia) || !def.horaValida(a.inicio) || !def.horaValida(a.fim)) continue;
		const repl = { atividade: Number(atividade) || 0, sala, dia, inicio: a.inicio, fim: a.fim, semana: def.diaDaSemana(dia) };
		const linhas = await consultar(`
			SELECT 'atividade' tipo, x.DESCRICAO nome, s.DESCRICAO nome_sala, TIME_FORMAT(h.HORA_INICIAL, '%H:%i') inicio, TIME_FORMAT(h.HORA_FINAL, '%H:%i') fim
			  FROM ${PED()}.extra_classe_horario h JOIN ${PED()}.extra_classe x ON x.ID_EXTRA_CLASSE = h.LIG_ID_EXTRA_CLASSE JOIN ${PED()}.sala s ON s.ID_SALA = h.LIG_ID_SALA
			 WHERE h.LIG_ID_SALA = :sala AND h.DATA_ATIVIDADE = :dia AND h.HORA_INICIAL < :fim AND h.HORA_FINAL > :inicio
			   AND x.ID_EXTRA_CLASSE <> :atividade AND x.SITUACAO <> 'False'
			UNION ALL
			SELECT 'reposição de aula', '', s.DESCRICAO, TIME_FORMAT(r.HORA_INICIO, '%H:%i'), TIME_FORMAT(r.HORA_FIM, '%H:%i')
			  FROM ${PED()}.pauta_aula_reposicao r JOIN ${PED()}.sala s ON s.ID_SALA = r.LIG_ID_SALA
			 WHERE r.LIG_ID_SALA = :sala AND r.DATA_REPOSICAO = :dia AND r.HORA_INICIO < :fim AND r.HORA_FIM > :inicio
			UNION ALL
			SELECT 'turma', t.DESCRICAO, s.DESCRICAO, TIME_FORMAT(h.HORA_INICIAL, '%H:%i'), TIME_FORMAT(h.HORA_FINAL, '%H:%i')
			  FROM ${PED()}.turma_horario h JOIN ${PED()}.turma t ON t.ID_TURMA = h.LIG_ID_TURMA JOIN ${PED()}.sala s ON s.ID_SALA = h.LIG_ID_SALA
			 WHERE h.LIG_ID_SALA = :sala AND UPPER(h.DIA_SEMANA) = :semana AND h.HORA_INICIAL < :fim AND h.HORA_FINAL > :inicio
			   AND t.DATA_INICIO <= :dia AND (t.DATA_TERMINO IS NULL OR t.DATA_TERMINO = '0000-00-00' OR t.DATA_TERMINO >= :dia)
			 LIMIT 10`, repl);
		for (const l of linhas) avisos.push(`a sala ${l.nome_sala} está ocupada em ${def.dataBr(dia)} das ${l.inicio} às ${l.fim} (${l.tipo}${l.nome ? ` ${l.nome}` : ''})`);
	}
	return [...new Set(avisos)];
}

async function gravarAtividade(req, res, operacao) {
	try {
		const body = req.body || {};
		if (body.confirmar !== true) {
			const avisos = await conflitos(body.aulas, operacao === 'update' ? codigoDe(req.params.id) : 0);
			if (avisos.length) {
				const lista = avisos.slice(0, 5).join('; ') + (avisos.length > 5 ? `; e mais ${avisos.length - 5}` : '');
				return res.status(409).json({ precisa_confirmar: true, avisos, message: `Conflito de sala: ${lista}. Gravar mesmo assim?` });
			}
		}
	} catch (erro) {
		return falha(res, erro, 'Erro ao conferir as salas. Nada foi gravado');
	}
	return cadastros.controlador('extra_classes')[operacao](req, res);
}

async function gravarMatricula(req, res, operacao) {
	try {
		const body = req.body || {};
		const codigo = operacao === 'update' ? codigoDe(req.params.id) : 0;
		const atividade = parseInt(body.atividade, 10) || 0;
		if (atividade && body.ativo !== 'N') {
			const ativa = defAtividade().MAT_ATIVA('m');
			// A matrícula que já ocupa uma vaga nesta atividade não conta como nova
			const [ja] = codigo ? await consultar(`SELECT m.ID_MATRICULA FROM ${PED()}.extra_classe_matricula m
				WHERE m.ID_MATRICULA = :codigo AND m.LIG_ID_EXTRA_CLASSE = :atividade AND ${ativa}`, { codigo, atividade }) : [];
			const [a] = ja ? [] : await consultar(`SELECT x.DESCRICAO nome, x.CAPACIDADE capacidade,
				(SELECT COUNT(*) FROM ${PED()}.extra_classe_matricula m WHERE m.LIG_ID_EXTRA_CLASSE = x.ID_EXTRA_CLASSE AND ${ativa}) matriculas
				FROM ${PED()}.extra_classe x WHERE x.ID_EXTRA_CLASSE = :atividade ${await defAtividade().restricao(req)}`, { atividade });
			if (a && Number(a.capacidade) > 0 && Number(a.matriculas) >= Number(a.capacidade)) {
				const lotada = `A atividade ${a.nome} está com a capacidade completa (${a.matriculas} de ${a.capacidade} matrículas).`;
				if (!(await helper.verificarPermissao('463.08', req.userId))) {
					return res.status(403).json({ success: false, permissao: '463.08', message: `${lotada.replace(/[<>&]/g, '')} ${mensagem('463.08')}` });
				}
				if (body.confirmar !== true) return res.status(409).json({ precisa_confirmar: true, message: `${lotada} Matricular mesmo assim?` });
			}
		}
	} catch (erro) {
		return falha(res, erro, 'Erro ao conferir a capacidade da atividade. Nada foi gravado');
	}
	return cadastros.controlador('extra_matriculas')[operacao](req, res);
}

// ---------------------------------------------------------------- chamada

const alunosDaData = (atividade, dia, transaction) => consultar(`SELECT m.ID_MATRICULA matricula, m.LIG_ID_PESSOA pessoa, IFNULL(c.NOME, '') nome,
	IF(${defAtividade().MAT_ATIVA('m')}, 'S', 'N') ativo, p.ID_CHAMADA chamada, IF(p.PRESENCA = 'True', 'S', IF(p.PRESENCA = 'False', 'N', '')) presente
	FROM ${PED()}.extra_classe_matricula m LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = m.LIG_ID_PESSOA
	LEFT JOIN ${PED()}.extra_classe_pauta p ON p.LIG_ID_MATRICULA = m.ID_MATRICULA AND p.DATA_AULA = :dia
	WHERE m.LIG_ID_EXTRA_CLASSE = :atividade AND (${defAtividade().MAT_ATIVA('m')} OR p.ID_CHAMADA IS NOT NULL)
	ORDER BY c.NOME, m.ID_MATRICULA`, { atividade, dia }, transaction);

/** GET /extra_classe/:id/chamada?data= — datas das aulas e os alunos da escolhida (padrão: a primeira sem chamada). */
async function chamada(req, res) {
	try {
		const r = await lerAtividade(req, codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Atividade não encontrada.' });
		const datas = [];
		r.aulas.forEach((a) => {
			const d = datas.find((x) => x.data === a.data);
			const horario = `${a.inicio}–${a.fim}, ${a.nome_sala}`;
			if (d) d.horarios.push(horario); else datas.push({ data: a.data, com_chamada: a.com_chamada, horarios: [horario] });
		});
		const pedida = String(req.query.data || '');
		if (pedida && !datas.some((d) => d.data === pedida)) return res.status(422).json({ message: 'Não há aula da atividade nessa data.' });
		const pendente = datas.find((d) => d.com_chamada === 'N');
		const dia = pedida || (pendente || datas[datas.length - 1] || {}).data || null;
		const alunos = dia ? await alunosDaData(r.codigo, dia) : [];
		res.json({ codigo: r.codigo, descricao: r.descricao, datas, data: dia, alunos: alunos.map((a) => ({ ...a, presente: a.presente || '' })) });
	} catch (erro) {
		falha(res, erro, 'Erro ao carregar a chamada');
	}
}

/** PUT /extra_classe/:id/chamada { data, presencas: [{ matricula, presente: 'S'|'N' }] } */
async function lancarChamada(req, res) {
	try {
		const def = defAtividade();
		const r = await lerAtividade(req, codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Atividade não encontrada.' });
		const body = req.body || {};
		const dia = String(body.data || '').slice(0, 10);
		const problemas = [];
		if (!r.aulas.some((a) => a.data === dia)) problemas.push('Escolha a data de uma aula da atividade');
		const presencas = new Map((Array.isArray(body.presencas) ? body.presencas : []).map((p) => [Number(p && p.matricula) || 0, p && p.presente]));
		const antes = problemas.length ? [] : await alunosDaData(r.codigo, dia);
		if (!problemas.length && !antes.length) problemas.push('A atividade não tem matrículas ativas');
		const pendentes = antes.filter((a) => !['S', 'N'].includes(presencas.get(Number(a.matricula))));
		if (pendentes.length) problemas.push(`Marque presente ou faltou para: ${pendentes.map((a) => a.nome || `matrícula ${a.matricula}`).join(', ')}`);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		await principal.transaction(async (t) => {
			for (const a of antes) {
				const valores = { presenca: presencas.get(Number(a.matricula)) === 'S' ? 'True' : 'False', matricula: a.matricula, dia };
				if (a.chamada) {
					await executar(`UPDATE ${PED()}.extra_classe_pauta SET PRESENCA = :presenca, DATA_ALTERACAO = CURDATE() WHERE LIG_ID_MATRICULA = :matricula AND DATA_AULA = :dia AND PRESENCA <> :presenca`, valores, t);
				} else {
					await executar(`INSERT INTO ${PED()}.extra_classe_pauta (LIG_ID_MATRICULA, PRESENCA, DATA_AULA, DATA_CADASTRO) VALUES (:matricula, :presenca, :dia, CURDATE())`, valores, t);
				}
			}
			// Marca do desktop: a aula já tem chamada
			await executar(`UPDATE ${PED()}.extra_classe_horario SET EXTRA_CLASSE_PAUTA_ID = (SELECT MIN(p.ID_CHAMADA) FROM ${PED()}.extra_classe_pauta p
				JOIN ${PED()}.extra_classe_matricula m ON m.ID_MATRICULA = p.LIG_ID_MATRICULA WHERE m.LIG_ID_EXTRA_CLASSE = :atividade AND p.DATA_AULA = :dia)
				WHERE LIG_ID_EXTRA_CLASSE = :atividade AND DATA_ATIVIDADE = :dia`, { atividade: r.codigo, dia }, t);
		});

		const texto = (lista, valor) => lista.map((a) => `${a.nome || `Matrícula ${a.matricula}`}: ${valor(a) === 'S' ? 'presente' : 'faltou'}`).join('; ');
		const jaFeitas = antes.filter((a) => a.chamada);
		const depois = texto(antes, (a) => presencas.get(Number(a.matricula)));
		const presentes = antes.filter((a) => presencas.get(Number(a.matricula)) === 'S').length;
		const anterior = texto(jaFeitas, (a) => a.presente);
		if (anterior !== depois) {
			await auditoria.registrar(req, {
				tabela: def.tabela, entidade: 'Atividade', rotulos: { chamada: `Chamada de ${def.dataBr(dia)}` }, registroId: r.codigo, acao: 'A',
				antes: { chamada: anterior }, depois: { chamada: depois }, descricao: `Chamada de ${def.dataBr(dia)}: ${def.descricao(r)}`,
			});
		}
		res.json({ message: `Chamada de ${def.dataBr(dia)} ${jaFeitas.length ? 'corrigida' : 'gravada'}: ${presentes} presente(s) e ${antes.length - presentes} falta(s).`, data: dia, presentes, faltas: antes.length - presentes });
	} catch (erro) {
		falha(res, erro, 'Erro ao gravar a chamada. Nada foi gravado');
	}
}

// ---------------------------------------------------------------- relatórios

const lerEmpresa = async (filial) => (Number(filial) ? (await consultar(`SELECT e.FILIAL codigo, e.RAZAO_SOCIAL razao_social, e.CNPJ cnpj, e.CIDADE cidade, e.ESTADO uf
	FROM ${PRI()}.empresas e WHERE e.FILIAL = :filial`, { filial: Number(filial) }))[0] || null : null);

/** GET /extra_classe/:id/pauta — a pauta em branco: atividade, aulas e matrículas ativas. */
async function pauta(req, res) {
	try {
		const r = await lerAtividade(req, codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Atividade não encontrada.' });
		const alunos = await consultar(`SELECT m.ID_MATRICULA matricula, IFNULL(c.NOME, '') nome FROM ${PED()}.extra_classe_matricula m
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = m.LIG_ID_PESSOA WHERE m.LIG_ID_EXTRA_CLASSE = :codigo AND ${defAtividade().MAT_ATIVA('m')} ORDER BY c.NOME, m.ID_MATRICULA`, { codigo: r.codigo });
		res.json({ codigo: r.codigo, descricao: r.descricao, nome_tipo: r.nome_tipo, nome_responsavel: r.nome_responsavel, aulas: r.aulas, alunos, empresa: await lerEmpresa(r.empresa) });
	} catch (erro) {
		falha(res, erro, 'Erro ao montar a pauta');
	}
}

/** GET /extra_classe_matricula/certificados/:ids — dados dos certificados (códigos separados por vírgula ou hífen, até 10). */
async function certificados(req, res) {
	try {
		const ids = [...new Set(String(req.params.ids || '').split(/[-,]/).map(codigoDe).filter(Boolean))];
		if (!ids.length) return res.status(422).json({ message: 'Escolha a matrícula para emitir o certificado.' });
		if (ids.length > LIMITE_CERTIFICADOS) return res.status(422).json({ message: `Até ${LIMITE_CERTIFICADOS} certificados por vez.` });
		const def = defAtividade();
		const linhas = await consultar(`SELECT m.ID_MATRICULA matricula, IFNULL(c.NOME, '') nome, x.ID_EXTRA_CLASSE atividade, x.DESCRICAO nome_atividade, ${def.EMPRESA(PED())} empresa,
			(SELECT COALESCE(ROUND(SUM(GREATEST(TIME_TO_SEC(TIMEDIFF(h.HORA_FINAL, h.HORA_INICIAL)), 0)) / 60), 0) FROM ${PED()}.extra_classe_horario h WHERE h.LIG_ID_EXTRA_CLASSE = x.ID_EXTRA_CLASSE) carga_minutos
			FROM ${PED()}.extra_classe_matricula m JOIN ${PED()}.extra_classe x ON x.ID_EXTRA_CLASSE = m.LIG_ID_EXTRA_CLASSE LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = m.LIG_ID_PESSOA
			WHERE m.ID_MATRICULA IN (:ids) ${await def.restricao(req)} ORDER BY x.DESCRICAO, c.NOME`, { ids });
		if (linhas.length !== ids.length) return res.status(404).json({ message: 'Matrícula não encontrada.' });
		const empresas = new Map();
		for (const l of linhas) if (!empresas.has(l.empresa)) empresas.set(l.empresa, await lerEmpresa(l.empresa));
		res.json(linhas.map((l) => ({ ...l, carga_minutos: Number(l.carga_minutos) || 0, empresa: empresas.get(l.empresa) })));
	} catch (erro) {
		falha(res, erro, 'Erro ao montar os certificados');
	}
}

module.exports = { gravarAtividade, gravarMatricula, chamada, lancarChamada, pauta, certificados, conflitos };
